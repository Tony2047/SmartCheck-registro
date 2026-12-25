package it.smartcheck.app.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlin.math.PI
import kotlin.math.sin

/**
 * Motore audio nativo su AudioAttributes.USAGE_ALARM (STREAM_ALARM).
 * Garantisce che Sirena EN54 e Klaxon Tamper ESP32 suonino anche con telefono
 * in modalita' Silenzioso / Vibrazione.
 */
object AlarmAudioEngine {

    private const val SAMPLE_RATE = 22050

    @Volatile
    private var playing = false

    @Volatile
    private var currentMode: String? = null

    private var workerThread: Thread? = null
    private var activeTrack: AudioTrack? = null

    @Synchronized
    fun start(mode: String) {
        val normalized = if (mode == "tamper") "tamper" else "emergency"
        if (playing && currentMode == normalized) return
        stop()

        playing = true
        currentMode = normalized
        val pcm = if (normalized == "tamper") buildTamperKlaxonPcm() else buildEmergencySirenPcm()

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
        t.name = "SmartCheckAlarmAudio"
        t.isDaemon = true
        workerThread = t
        t.start()
    }

    @Synchronized
    fun stop() {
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
    }

    private fun buildEmergencySirenPcm(): ShortArray {
        val totalSamples = (SAMPLE_RATE * 1.18).toInt()
        val activeSamples = (SAMPLE_RATE * 1.10).toInt()
        val halfActive = activeSamples / 2
        val out = ShortArray(totalSamples)
        var phase1 = 0.0
        var phase2 = 0.0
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
            val freq = 780.0 + 400.0 * frac
            phase1 += 2.0 * PI * freq / SAMPLE_RATE
            phase2 += 2.0 * PI * (freq * 1.5) / SAMPLE_RATE

            val env = when {
                i < 900 -> i / 900.0
                i > activeSamples - 900 -> (activeSamples - i) / 900.0
                else -> 1.0
            }
            val sample = (0.72 * sin(phase1) + 0.24 * sin(phase2)) * env * 25000.0
            out[i] = sample.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return out
    }

    private fun buildTamperKlaxonPcm(): ShortArray {
        val totalSamples = (SAMPLE_RATE * 0.82).toInt()
        val out = ShortArray(totalSamples)
        val bursts = arrayOf(
            Triple(0.00, 0.11, 2350.0),
            Triple(0.16, 0.27, 1750.0),
            Triple(0.32, 0.43, 2350.0)
        )
        var phase = 0.0
        for (i in 0 until totalSamples) {
            val t = i.toDouble() / SAMPLE_RATE
            var freq = 0.0
            var env = 0.0
            for ((s, e, f) in bursts) {
                if (t in s..e) {
                    freq = f
                    val pos = (t - s) / (e - s)
                    env = when {
                        pos < 0.08 -> pos / 0.08
                        pos > 0.88 -> (1.0 - pos) / 0.12
                        else -> 1.0
                    }
                    break
                }
            }
            if (freq <= 0.0) {
                out[i] = 0
            } else {
                phase += 2.0 * PI * freq / SAMPLE_RATE
                val sq = if (sin(phase) >= 0.0) 1.0 else -1.0
                val mix = (0.55 * sin(phase) + 0.45 * sq) * env * 22000.0
                out[i] = mix.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
            }
        }
        return out
    }
}
