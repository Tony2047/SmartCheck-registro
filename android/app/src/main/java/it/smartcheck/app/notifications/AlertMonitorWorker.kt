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
import it.smartcheck.app.widget.SmartCheckWidgetProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class AlertMonitorWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build()

    override suspend fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val sessionCookie = prefs.getString(KEY_SESSION_COOKIE, null) ?: return Result.success()
        if (!sessionCookie.contains("sc_session=")) return Result.success()

        val baseUrl = BuildConfig.BASE_URL.trimEnd('/')

        val cachedRole = prefs.getString(KEY_USER_ROLE, "") ?: ""
        val role = fetchRoleIfNeeded(baseUrl, sessionCookie, cachedRole).also {
            if (it.isNotEmpty() && it != cachedRole) {
                prefs.edit().putString(KEY_USER_ROLE, it).apply()
            }
        }
        val isStudent = role.equals("studente", ignoreCase = true)

        // 1. EMERGENZE EVACUAZIONE (TUTTI I RUOLI)
        getJson("$baseUrl/api/emergencies/active", sessionCookie)?.let { json ->
            val active = json.optBoolean("active", false)
            val shouldSound = json.optBoolean("should_sound_siren", false)
            if (active && shouldSound) {
                val em = json.optJSONObject("school_emergency")
                    ?: json.optJSONArray("emergencies")?.optJSONObject(0)
                val ts = em?.optLong("started_ts", 0L) ?: 0L
                val lastNotifiedTs = prefs.getLong(KEY_LAST_EM_TS, 0L)
                if (ts > 0L && ts != lastNotifiedTs) {
                    val isDrill = em?.optString("mode", "real") == "drill"
                    val src = em?.optString("source", "EN54") ?: "EN54"
                    AlertNotifier.notifyEmergency(applicationContext, isDrill, src)
                    prefs.edit().putLong(KEY_LAST_EM_TS, ts).apply()
                }
            } else if (!active) {
                prefs.edit().putLong(KEY_LAST_EM_TS, 0L).apply()
            }
        }

        // Filtro di sicurezza: gli Studenti non ricevono Tamper, Uscite altrui o Chat Staff
        if (isStudent || role.isEmpty()) {
            return Result.success()
        }

        // 2. ALLARMI TAMPER ESP32 (SOLO DOCENTE / DIRIGENTE / ADMIN)
        getJson("$baseUrl/api/security/tamper-status", sessionCookie)?.let { json ->
            val active = json.optBoolean("active", false)
            val shouldSound = json.optBoolean("should_sound_siren", false)
            if (active && shouldSound) {
                val first = json.optJSONArray("alerts")?.optJSONObject(0)
                if (first != null) {
                    val code = first.optString("device_code", "ESP32")
                    val lastSeen = first.optLong("last_seen", 0L)
                    val key = "$code:$lastSeen"
                    if (key != prefs.getString(KEY_LAST_TAMPER_KEY, "")) {
                        AlertNotifier.notifyTamper(
                            applicationContext,
                            code,
                            first.optString("location", first.optString("device_name", "Aula")),
                            first.optString("tamper_reason", "MANOMISSIONE_RILEVATA")
                        )
                        prefs.edit().putString(KEY_LAST_TAMPER_KEY, key).apply()
                    }
                }
            } else if (!active) {
                prefs.edit().remove(KEY_LAST_TAMPER_KEY).apply()
            }
        }

        // 3. RICHIESTE USCITA ANTICIPATA IN ATTESA (STAFF)
        getJson("$baseUrl/api/early-exit/pending", sessionCookie)?.let { json ->
            val count = json.optInt("count", 0)
            val arr = json.optJSONArray("pending")
            val topId = arr?.optJSONObject(0)?.optInt("id", 0) ?: 0
            if (count > 0 && topId > 0 && topId != prefs.getInt(KEY_LAST_EXIT_ID, 0)) {
                val name = arr?.optJSONObject(0)?.optString("student_name", "Studente") ?: "Studente"
                AlertNotifier.notifyEarlyExit(applicationContext, count, name)
                prefs.edit().putInt(KEY_LAST_EXIT_ID, topId).apply()
            }
        }

        // 4. CHAT INTERNA STAFF NON LETTA
        getJson("$baseUrl/api/chat/overview", sessionCookie)?.let { json ->
            val unread = json.optInt("total_unread", 0)
            val prevUnread = prefs.getInt(KEY_LAST_CHAT_UNREAD, 0)
            if (unread > prevUnread && unread > 0) {
                AlertNotifier.notifyChatUnread(applicationContext, unread)
            }
            prefs.edit().putInt(KEY_LAST_CHAT_UNREAD, unread).apply()
        }

        // 5. AGGIORNAMENTO WIDGET ANDROID HOME SCREEN
        getJson("$baseUrl/api/widget/summary", sessionCookie)?.let { wj ->
            SmartCheckWidgetProvider.saveAndUpdate(
                applicationContext,
                wj.optString("badge", "SMARTCHECK"),
                wj.optString("title", "SmartCheck FIELD.OS"),
                wj.optString("subtitle", ""),
                wj.optString("detail", ""),
                wj.optBoolean("emergency_active", false)
            )
        }

        return Result.success()
    }

    private fun fetchRoleIfNeeded(baseUrl: String, cookie: String, fallback: String): String {
        val me = getJson("$baseUrl/api/auth/me", cookie)
        val r = me?.optJSONObject("user")?.optString("role", "")
        return if (!r.isNullOrBlank()) r else fallback
    }

    private fun getJson(url: String, cookie: String): JSONObject? {
        return try {
            val req = Request.Builder()
                .url(url)
                .header("Cookie", cookie)
                .header("Accept", "application/json")
                .header("User-Agent", "SmartCheckAndroid/${BuildConfig.VERSION_NAME}")
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return null
                val body = resp.body?.string() ?: return null
                JSONObject(body)
            }
        } catch (_: Throwable) {
            null
        }
    }

    companion object {
        const val WORK_NAME = "SmartCheckBackgroundAlertMonitor"
        const val PREFS_NAME = "smartcheck_session_bridge"
        const val KEY_SESSION_COOKIE = "session_cookie"
        const val KEY_USER_ROLE = "user_role"
        const val KEY_ECO_MODE = "eco_mode"
        private const val KEY_LAST_EM_TS = "last_em_ts"
        private const val KEY_LAST_TAMPER_KEY = "last_tamper_key"
        private const val KEY_LAST_EXIT_ID = "last_exit_id"
        private const val KEY_LAST_CHAT_UNREAD = "last_chat_unread"

        fun schedule(context: Context, ecoMode: Boolean = false) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val intervalMinutes = if (ecoMode) 30L else 15L
            val req = PeriodicWorkRequestBuilder<AlertMonitorWorker>(intervalMinutes, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                req
            )
        }
    }
}
