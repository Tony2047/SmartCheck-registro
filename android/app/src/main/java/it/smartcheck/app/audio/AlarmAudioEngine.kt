package it.smartcheck.app.audio

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import kotlin.math.PI
import kotlin.math.sin
import kotlin.math.tanh

/**
 * Motore audio nativo AD ALTA POTENZA su AudioAttributes.USAGE_ALARM (STREAM_ALARM).
 * - Forza automaticamente il volume STREAM_ALARM al 100% durante l'allarme e lo ripristina allo stop.
 * - Richiede AudioFocus esclusivo per abbassare/fermare eventuali contenuti multimediali attivi.
 * - Sintetizza forme d'onda ad alto RMS ricche di armoniche nella banda 1.5 - 3.4 kHz (massima resa su speaker smartphone).
 */
object AlarmAudioEngine {

    private const val SAMPLE_RATE = 24000

    @Volatile
    private var playing = false

    @Volatile
    private var currentMode: String? = null

    private var workerThread: Thread? = null
    private var activeTrack: AudioTrack? = null
    private var savedAlarmVolume: Int = -1
    private var audioFocusRequest: AudioFocusRequest? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var testStopRunnable: Runnable? = null

    @Synchronized
    fun start(context: Context, mode: String) {
        val normalized = if (mode == "tamper") "tamper" else "emergency"
        cancelScheduledTestStop()
        if (playing && currentMode == normalized) return
        stop(context)

        val appCtx = context.applicationContext
        boostAlarmStreamToMax(appCtx)

        playing = true
        currentMode = normalized
        val pcm = if (normalized == "tamper") buildLoudTamperKlaxonPcm() else buildLoudEmergencySirenPcm()

        val t = Thread {
            var track: AudioTrack? = null
            try {
                val minBuf = AudioTrack.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_OUT_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                ).coerceAtLeast(4096)

                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()

                val format = AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()

                track = AudioTrack.Builder()
                    .setAudioAttributes(attrs)
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(minBuf * 2)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()

                try {
                    track.setVolume(AudioTrack.getMaxVolume())
                } catch (_: Throwable) {
                }

                synchronized(this@AlarmAudioEngine) {
                    if (!playing) {
                        track.release()
                        return@Thread
                    }
                    activeTrack = track
                }

                track.play()
                while (playing) {
                    val written = track.write(pcm, 0, pcm.size)
                    if (written < 0) break
                }
            } catch (_: Throwable) {
            } finally {
                try {
                    track?.pause()
                    track?.flush()
                    track?.stop()
                } catch (_: Throwable) {
                }
                try {
                    track?.release()
                } catch (_: Throwable) {
                }
                synchronized(this@AlarmAudioEngine) {
                    if (activeTrack === track) activeTrack = null
                }
            }
        }
        t.name = "SmartCheckAlarmAudioMax"
        t.isDaemon = true
        workerThread = t
        t.start()
    }

    @Synchronized
    fun testShort(context: Context, mode: String, durationMs: Long = 3200L) {
        val appCtx = context.applicationContext
        start(appCtx, mode)
        val r = Runnable { stop(appCtx) }
        testStopRunnable = r
        mainHandler.postDelayed(r, durationMs.coerceIn(1000L, 8000L))
    }

    @Synchronized
    fun stop(context: Context? = null) {
        cancelScheduledTestStop()
        playing = false
        currentMode = null
        try {
            activeTrack?.pause()
            activeTrack?.flush()
            activeTrack?.stop()
        } catch (_: Throwable) {
        }
        try {
            workerThread?.interrupt()
        } catch (_: Throwable) {
        }
        workerThread = null

        if (context != null) {
            restoreAlarmStream(context.applicationContext)
        }
    }

    fun getAlarmVolumeSummary(context: Context): String {
        return try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return "N/D"
            val cur = am.getStreamVolume(AudioManager.STREAM_ALARM)
            val max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM).coerceAtLeast(1)
            val pct = (cur * 100) / max
            "$pct% ($cur/$max) — boost auto 100%"
        } catch (_: Throwable) {
            "N/D"
        }
    }

    private fun cancelScheduledTestStop() {
        testStopRunnable?.let { mainHandler.removeCallbacks(it) }
        testStopRunnable = null
    }

    private fun boostAlarmStreamToMax(context: Context) {
        try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                    .setAudioAttributes(attrs)
                    .setWillPauseWhenDucked(false)
                    .build()
                audioFocusRequest = req
                am.requestAudioFocus(req)
            }
            val current = am.getStreamVolume(AudioManager.STREAM_ALARM)
            val maxVol = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            if (savedAlarmVolume < 0) {
                savedAlarmVolume = current
            }
            if (current < maxVol) {
                am.setStreamVolume(AudioManager.STREAM_ALARM, maxVol, 0)
            }
        } catch (_: Throwable) {
        }
    }

    private fun restoreAlarmStream(context: Context) {
        try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
            if (savedAlarmVolume >= 0) {
                val maxVol = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
                am.setStreamVolume(AudioManager.STREAM_ALARM, savedAlarmVolume.coerceIn(0, maxVol), 0)
                savedAlarmVolume = -1
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { am.abandonAudioFocusRequest(it) }
                audioFocusRequest = null
            }
        } catch (_: Throwable) {
        }
    }

    private fun buildLoudEmergencySirenPcm(): ShortArray {
        val totalSamples = (SAMPLE_RATE * 1.12).toInt()
        val activeSamples = (SAMPLE_RATE * 1.08).toInt()
        val halfActive = activeSamples / 2
        val out = ShortArray(totalSamples)
        var p1 = 0.0
        var p2 = 0.0
        var p3 = 0.0
        for (i in 0 until totalSamples) {
            if (i >= activeSamples) {
                out[i] = 0
                continue
            }
            val frac = if (i < halfActive) {
                i.toDouble() / halfActive
            } else {
                1.0 - ((i - halfActive).toDouble() / (activeSamples - halfActive))
            }
            val f = 850.0 + 800.0 * frac
            p1 += 2.0 * PI * f / SAMPLE_RATE
            p2 += 2.0 * PI * (f * 2.0) / SAMPLE_RATE
            p3 += 2.0 * PI * (f * 3.0) / SAMPLE_RATE

            val env = when {
                i < 480 -> i / 480.0
                i > activeSamples - 480 -> (activeSamples - i) / 480.0
                else -> 1.0
            }
            val raw = 1.45 * sin(p1) + 0.95 * sin(p2) + 0.55 * sin(p3)
            val saturated = tanh(raw * 1.85) * env * 32600.0
            out[i] = saturated.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return out
    }

    private fun buildLoudTamperKlaxonPcm(): ShortArray {
        val totalSamples = (SAMPLE_RATE * 0.84).toInt()
        val out = ShortArray(totalSamples)
        val bursts = arrayOf(
            Triple(0.00, 0.12, 2750.0),
            Triple(0.15, 0.27, 2100.0),
            Triple(0.30, 0.42, 2750.0),
            Triple(0.45, 0.57, 2100.0)
        )
        var phase = 0.0
        var phaseSub = 0.0
        for (i in 0 until totalSamples) {
            val t = i.toDouble() / SAMPLE_RATE
            var freq = 0.0
            var env = 0.0
            for ((s, e, f) in bursts) {
                if (t in s..e) {
                    freq = f
                    val pos = (t - s) / (e - s)
                    env = when {
                        pos < 0.04 -> pos / 0.04
                        pos > 0.93 -> (1.0 - pos) / 0.07
                        else -> 1.0
                    }
                    break
                }
            }
            if (freq <= 0.0) {
                out[i] = 0
            } else {
                phase += 2.0 * PI * freq / SAMPLE_RATE
                phaseSub += 2.0 * PI * (freq * 0.5) / SAMPLE_RATE
                val sq = if (sin(phase) >= 0.0) 1.0 else -1.0
                val raw = 1.45 * sq + 0.85 * sin(phase) + 0.50 * sin(phaseSub)
                val saturated = tanh(raw * 2.15) * env * 32600.0
                out[i] = saturated.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
            }
        }
        return out
    }
}
