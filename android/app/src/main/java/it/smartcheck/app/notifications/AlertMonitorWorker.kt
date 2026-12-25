package it.smartcheck.app.notifications

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import it.smartcheck.app.BuildConfig
import it.smartcheck.app.data.PersistentCookieJar
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class AlertMonitorWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val cookiePrefs = applicationContext.getSharedPreferences(PersistentCookieJar.PREFS_COOKIES, Context.MODE_PRIVATE)
        val token = cookiePrefs.getString("sc_session", null) ?: return Result.success()
        if (token.isBlank()) return Result.success()
        val cookieHeader = "sc_session=$token"

        val statePrefs = applicationContext.getSharedPreferences("smartcheck_alert_state", Context.MODE_PRIVATE)
        val client = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .build()
        val baseUrl = BuildConfig.BASE_URL.trimEnd('/')

        // 1. Emergenza / Prova di Evacuazione Intero Istituto
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/emergencies/active")
                .header("Cookie", cookieHeader)
                .header("Accept", "application/json")
                .build()
            client.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val json = JSONObject(resp.body?.string() ?: "{}")
                    val active = json.optBoolean("active", false)
                    val shouldSound = json.optBoolean("should_sound_siren", false)
                    val em = json.optJSONObject("school_emergency")
                        ?: json.optJSONArray("emergencies")?.optJSONObject(0)
                    if (active && shouldSound && em != null) {
                        val isDrill = em.optString("mode") == "drill"
                        val key = "${em.optLong("started_ts", 0)}_${em.optString("mode")}"
                        if (statePrefs.getString("last_em_key", "") != key) {
                            statePrefs.edit().putString("last_em_key", key).apply()
                            AlertNotifier.showNotification(
                                context = applicationContext,
                                channelId = AlertNotifier.CHANNEL_EMERGENCY,
                                notificationId = 9001,
                                title = if (isDrill) "PROVA DI EVACUAZIONE — INTERO ISTITUTO" else "EVACUAZIONE REALE — INTERO ISTITUTO",
                                body = if (isDrill) {
                                    "Esercitazione ufficiale in corso su tutta la scuola. Tocca per aprire SmartCheck e il Contrappello."
                                } else {
                                    "ALLARME REALE ATTIVO! Abbandonare l'edificio verso il Punto di Raccolta."
                                },
                                highPriority = true
                            )
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        // 2. Antifurto / Tamper ESP32 (solo Staff)
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/security/tamper-status")
                .header("Cookie", cookieHeader)
                .header("Accept", "application/json")
                .build()
            client.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val json = JSONObject(resp.body?.string() ?: "{}")
                    val shouldSound = json.optBoolean("should_sound_siren", false)
                    val alerts = json.optJSONArray("alerts")
                    if (shouldSound && alerts != null && alerts.length() > 0) {
                        val a = alerts.getJSONObject(0)
                        val key = "${a.optString("device_code")}_${a.optLong("last_seen", 0)}"
                        if (statePrefs.getString("last_tamper_key", "") != key) {
                            statePrefs.edit().putString("last_tamper_key", key).apply()
                            AlertNotifier.showNotification(
                                context = applicationContext,
                                channelId = AlertNotifier.CHANNEL_TAMPER,
                                notificationId = 9002,
                                title = "ALLARME ANTIFURTO ESP32",
                                body = "${a.optString("device_name")} (${a.optString("location")}): ${a.optString("tamper_reason")}",
                                highPriority = true
                            )
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        // 3. Richieste Uscita Anticipata (solo Staff)
        try {
            val req = Request.Builder()
                .url("$baseUrl/api/early-exit/pending")
                .header("Cookie", cookieHeader)
                .header("Accept", "application/json")
                .build()
            client.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    val json = JSONObject(resp.body?.string() ?: "{}")
                    val pending = json.optJSONArray("pending")
                    if (pending != null && pending.length() > 0) {
                        val first = pending.getJSONObject(0)
                        val topId = first.optInt("id", 0)
                        if (topId > 0 && statePrefs.getInt("last_exit_id", 0) != topId) {
                            statePrefs.edit().putInt("last_exit_id", topId).apply()
                            AlertNotifier.showNotification(
                                context = applicationContext,
                                channelId = AlertNotifier.CHANNEL_EXIT,
                                notificationId = 9003,
                                title = "Richiesta Uscita Anticipata (${first.optString("class_name")})",
                                body = "${first.optString("student_name")}: ${first.optString("reason")}",
                                highPriority = false
                            )
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "SmartCheckBackgroundAlertMonitor"

        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = PeriodicWorkRequestBuilder<AlertMonitorWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }
    }
}
