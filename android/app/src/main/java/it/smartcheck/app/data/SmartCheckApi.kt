package it.smartcheck.app.data

import android.content.Context
import it.smartcheck.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

class PersistentCookieJar(context: Context) : CookieJar {
    private val prefs = context.getSharedPreferences(PREFS_COOKIES, Context.MODE_PRIVATE)

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val editor = prefs.edit()
        cookies.forEach { c ->
            if (c.name == "sc_session") {
                if (c.value.isBlank() || c.expiresAt <= System.currentTimeMillis()) {
                    editor.remove("sc_session")
                } else {
                    editor.putString("sc_session", c.value)
                }
            }
        }
        editor.apply()
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        val token = prefs.getString("sc_session", null) ?: return emptyList()
        return listOf(
            Cookie.Builder()
                .name("sc_session")
                .value(token)
                .domain(url.host)
                .path("/")
                .build()
        )
    }

    fun clear() {
        prefs.edit().remove("sc_session").apply()
    }

    companion object {
        const val PREFS_COOKIES = "smartcheck_cookies"
    }
}

class SmartCheckApi(context: Context) {
    private val baseUrl = BuildConfig.BASE_URL.trimEnd('/')
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val cookieJar = PersistentCookieJar(context.applicationContext)

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private suspend fun requestJson(
        path: String,
        method: String = "GET",
        body: JSONObject? = null
    ): JSONObject = withContext(Dispatchers.IO) {
        val builder = Request.Builder()
            .url("$baseUrl$path")
            .header("Accept", "application/json")
            .header("User-Agent", "SmartCheckAndroid/${BuildConfig.VERSION_NAME}")

        if (method == "POST" || method == "PUT") {
            val payload = (body ?: JSONObject()).toString().toRequestBody(jsonMedia)
            builder.method(method, payload)
        } else if (method == "DELETE") {
            builder.delete()
        } else {
            builder.get()
        }

        httpClient.newCall(builder.build()).execute().use { resp ->
            val raw = resp.body?.string().orEmpty()
            val obj = runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
            if (!resp.isSuccessful) {
                val msg = obj.optString("error").ifBlank { "Errore HTTP ${resp.code}" }
                throw IllegalStateException(msg)
            }
            obj
        }
    }

    suspend fun checkAppUpdate(): AppUpdateInfo? {
        val obj = requestJson("/api/app/latest")
        val apkUrl = obj.optString("apk_url", "").trim()
        val code = obj.optInt("version_code", 1)
        if (apkUrl.isBlank()) return null
        return AppUpdateInfo(
            versionName = obj.optString("version_name", "1.0.0"),
            versionCode = code,
            apkUrl = apkUrl,
            changelog = obj.optString("changelog", "Nuovo aggiornamento disponibile"),
            mandatory = obj.optBoolean("mandatory", false),
            updatedAt = obj.optString("updated_at", "")
        )
    }

    suspend fun verifyUser(identifier: String): Pair<String, String> {
        val res = requestJson("/api/auth/verify", "POST", JSONObject().put("username", identifier.trim()))
        return res.getString("username") to res.optString("full_name", identifier)
    }

    suspend fun login(username: String, password: String): UserSession {
        val res = requestJson(
            "/api/auth/login",
            "POST",
            JSONObject().put("username", username).put("password", password)
        )
        return parseUser(res.getJSONObject("user"))
    }

    suspend fun me(): UserSession? = runCatching {
        val res = requestJson("/api/auth/me")
        parseUser(res.getJSONObject("user"))
    }.getOrNull()

    suspend fun logout() {
        runCatching { requestJson("/api/auth/logout", "POST") }
        cookieJar.clear()
    }

    suspend fun getConfigClasses(): Pair<String, List<DeptClasses>> {
        val res = requestJson("/api/config")
        val year = res.optString("schoolYear", "2026/2027")
        val arr = res.optJSONArray("classes") ?: JSONArray()
        val out = mutableListOf<DeptClasses>()
        for (i in 0 until arr.length()) {
            val d = arr.getJSONObject(i)
            val cArr = d.optJSONArray("classes") ?: JSONArray()
            val clsList = List(cArr.length()) { idx -> cArr.getString(idx) }
            out.add(
                DeptClasses(
                    dept = d.optString("dept", "CLASSI"),
                    badge = d.optString("badge", ""),
                    accent = d.optString("accent", "blue"),
                    classes = clsList
                )
            )
        }
        return year to out
    }

    suspend fun getClassBundle(className: String, dateIso: String = todayIso()): ClassBundle {
        val encCls = URLEncoder.encode(className, "UTF-8")
        val res = requestJson("/api/class-bundle/$encCls?date=$dateIso")

        val attMap = mutableMapOf<Int, Triple<String, String, String?>>()
        val attArr = res.optJSONArray("attendance") ?: JSONArray()
        for (i in 0 until attArr.length()) {
            val a = attArr.getJSONObject(i)
            attMap[a.getInt("student_id")] = Triple(
                a.optString("status", "assente"),
                a.optString("time", "--:--"),
                a.optString("first_in").ifBlank { null }
            )
        }

        val studsArr = res.optJSONArray("students") ?: JSONArray()
        val students = mutableListOf<StudentRow>()
        for (i in 0 until studsArr.length()) {
            val s = studsArr.getJSONObject(i)
            val id = s.getInt("id")
            val att = attMap[id]
            students.add(
                StudentRow(
                    id = id,
                    fullName = s.optString("full_name", "--"),
                    deskId = s.optString("desk_id").ifBlank { null },
                    status = att?.first ?: "assente",
                    time = att?.second ?: "--:--",
                    firstIn = att?.third
                )
            )
        }

        val qArr = res.optJSONArray("bathroomQueue") ?: JSONArray()
        val queue = List(qArr.length()) { i ->
            val q = qArr.getJSONObject(i)
            QueueEntry(
                id = q.optInt("id"),
                studentId = q.optInt("student_id"),
                studentName = q.optString("student_name", "--"),
                bookedAt = q.optString("booked_at", "--:--")
            )
        }

        val eeArr = res.optJSONArray("earlyExitRequests") ?: JSONArray()
        val earlyExits = List(eeArr.length()) { i ->
            val e = eeArr.getJSONObject(i)
            EarlyExitReq(
                id = e.optInt("id"),
                studentId = e.optInt("student_id"),
                studentName = e.optString("student_name", "--"),
                className = e.optString("class_name", className),
                requestedAt = e.optString("requested_at", "--:--"),
                reason = e.optString("reason", "Permesso uscita"),
                status = e.optString("status", "pending"),
                decidedBy = e.optString("decided_by").ifBlank { null }
            )
        }

        val ttObj = res.optJSONObject("timetable")
        val timetable = ttObj?.let { tt ->
            val slotsArr = tt.optJSONArray("slots") ?: JSONArray()
            val todayArr = tt.optJSONArray("today_schedule") ?: JSONArray()
            val slots = List(slotsArr.length()) { idx ->
                val sl = slotsArr.getJSONObject(idx)
                TimetableSlot(
                    hour = sl.optInt("hour", idx + 1),
                    start = sl.optString("start", ""),
                    end = sl.optString("end", ""),
                    subject = if (idx < todayArr.length()) todayArr.optString(idx, "") else ""
                )
            }
            val weeklyMap = mutableMapOf<String, List<String>>()
            val schedObj = tt.optJSONObject("schedule")
            if (schedObj != null) {
                val keys = schedObj.keys()
                while (keys.hasNext()) {
                    val dk = keys.next()
                    val dArr = schedObj.optJSONArray(dk) ?: JSONArray()
                    weeklyMap[dk] = List(dArr.length()) { i -> dArr.optString(i, "") }
                }
            }
            TimetableInfo(
                matchedClass = tt.optString("matched_class", className),
                effectiveDate = tt.optString("effective_date", ""),
                dayKey = tt.optString("day_key", "lun"),
                currentHour = if (tt.isNull("current_hour")) null else tt.optInt("current_hour"),
                currentSubject = tt.optString("current_subject").ifBlank { null },
                nextHour = if (tt.isNull("next_hour")) null else tt.optInt("next_hour"),
                nextSubject = tt.optString("next_subject").ifBlank { null },
                todaySlots = slots,
                weeklySchedule = weeklyMap
            )
        }

        val wdAlertsArr = res.optJSONObject("watchdog")?.optJSONArray("alerts") ?: JSONArray()
        val wdAlerts = List(wdAlertsArr.length()) { i ->
            val a = wdAlertsArr.getJSONObject(i)
            WatchdogAlert(
                type = a.optString("type", ""),
                severity = a.optString("severity", "info"),
                studentId = if (a.isNull("student_id")) null else a.optInt("student_id"),
                message = a.optString("message", "")
            )
        }

        val agArr = res.optJSONArray("agenda") ?: JSONArray()
        val agenda = List(agArr.length()) { i ->
            val g = agArr.getJSONObject(i)
            AgendaItem(
                id = g.optInt("id"),
                date = g.optString("date", ""),
                subject = g.optString("subject", "Materia"),
                type = g.optString("type", "compito"),
                description = g.optString("description", "")
            )
        }

        val nbArr = res.optJSONArray("notices") ?: JSONArray()
        val notices = List(nbArr.length()) { i ->
            val n = nbArr.getJSONObject(i)
            NoticeItem(
                id = n.optInt("id"),
                date = n.optString("date", ""),
                category = n.optString("category", "Circolare"),
                title = n.optString("title", "Comunicazione"),
                body = n.optString("body", ""),
                author = n.optString("author", "Segreteria")
            )
        }

        return ClassBundle(
            classId = res.optString("classId", className),
            students = students,
            bathroomQueue = queue,
            earlyExitRequests = earlyExits,
            timetable = timetable,
            watchdogAlerts = wdAlerts,
            agenda = agenda,
            notices = notices
        )
    }

    suspend fun getActiveEmergency(): SchoolEmergencyState? {
        val res = requestJson("/api/emergencies/active")
        if (!res.optBoolean("active", false)) return null
        val em = res.optJSONObject("school_emergency")
            ?: res.optJSONArray("emergencies")?.optJSONObject(0)
            ?: return null
        if (!em.optBoolean("active", false)) return null

        val clsArr = em.optJSONArray("all_classes") ?: JSONArray()
        val allCls = List(clsArr.length()) { i -> clsArr.optString(i) }

        val repObj = em.optJSONObject("class_reports")
        val reports = mutableMapOf<String, EmergencyClassReport>()
        if (repObj != null) {
            val keys = repObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val r = repObj.optJSONObject(k) ?: continue
                reports[k] = EmergencyClassReport(
                    className = r.optString("class_name", k),
                    safeCount = r.optInt("safe_count", 0),
                    totalPresent = r.optInt("total_present", 0),
                    missingCount = r.optInt("missing_count", 0),
                    declaredBy = r.optString("declared_by", "Docente"),
                    declaredAt = r.optString("declared_at", "")
                )
            }
        }

        return SchoolEmergencyState(
            active = true,
            mode = em.optString("mode", "real"),
            source = em.optString("source", "Istituto"),
            triggeredAt = em.optString("triggered_at", ""),
            startedTs = em.optLong("started_ts", System.currentTimeMillis()),
            allClasses = allCls,
            classReports = reports,
            shouldSoundSiren = res.optBoolean("should_sound_siren", false)
        )
    }

    suspend fun startSchoolEmergency(mode: String, className: String = "ALL") {
        requestJson(
            "/api/emergency/state",
            "POST",
            JSONObject()
                .put("class_name", className)
                .put("active", true)
                .put("mode", mode)
                .put("action", "start_school")
        )
    }

    suspend fun submitEmergencyClassReport(
        className: String,
        mode: String,
        safeCount: Int,
        totalPresent: Int,
        missingNames: List<String>,
        assemblyPoint: String,
        notes: String,
        closeWholeSchool: Boolean
    ) {
        val missingArr = JSONArray()
        missingNames.forEach { n ->
            missingArr.put(JSONObject().put("name", n).put("last_location", "Non confermato al contrappello"))
        }
        val decl = JSONObject()
            .put("missing_students", missingArr)
            .put("flags", JSONArray())
            .put("assembly_point", assemblyPoint)
            .put("notes", notes)

        requestJson(
            "/api/emergency/state",
            "POST",
            JSONObject()
                .put("class_name", if (closeWholeSchool) "ALL" else className)
                .put("report_class", className)
                .put("action", if (closeWholeSchool) "close_school" else "class_report")
                .put("active", false)
                .put("mode", mode)
                .put("safe_count", safeCount)
                .put("total_present", totalPresent)
                .put("declaration", decl)
        )
    }

    suspend fun closeWholeSchoolEmergency() {
        requestJson(
            "/api/emergency/state",
            "POST",
            JSONObject()
                .put("class_name", "ALL")
                .put("active", false)
                .put("action", "close_school")
        )
    }

    suspend fun getTamperAlerts(): List<TamperAlert> {
        val res = requestJson("/api/security/tamper-status")
        val arr = res.optJSONArray("alerts") ?: return emptyList()
        return List(arr.length()) { i ->
            val a = arr.getJSONObject(i)
            TamperAlert(
                deviceCode = a.optString("device_code", "--"),
                deviceName = a.optString("device_name", "--"),
                location = a.optString("location", "--"),
                tamperReason = a.optString("tamper_reason", "MANOMISSIONE")
            )
        }
    }

    suspend fun resetAllTamperAlerts() {
        requestJson("/api/security/tamper-reset", "POST", JSONObject().put("device_code", "ALL"))
    }

    suspend fun setAttendance(studentId: Int, className: String, status: String) {
        val body = JSONObject()
            .put("student_id", studentId)
            .put("class_id", className)
            .put("date", todayIso())
            .put("status", status)
            .put("time", nowTimeHm())
        requestJson("/api/attendance", "POST", body)
    }

    suspend fun joinBathroomQueue(user: UserSession) {
        requestJson(
            "/api/bathroom-queue/join",
            "POST",
            JSONObject()
                .put("student_id", user.id)
                .put("student_name", user.name)
                .put("desk_id", user.deskId ?: JSONObject.NULL)
                .put("class_name", user.className)
                .put("booked_at", nowTimeHm())
        )
    }

    suspend fun leaveBathroomQueue(studentId: Int, className: String) {
        requestJson(
            "/api/bathroom-queue/remove",
            "POST",
            JSONObject()
                .put("identifier", studentId)
                .put("class_name", className)
        )
    }

    suspend fun startBathroomTurn(className: String, studentId: Int) {
        requestJson(
            "/api/bathroom-queue/start",
            "POST",
            JSONObject()
                .put("class_name", className)
                .put("student_id", studentId)
        )
    }

    suspend fun returnFromBathroom(className: String, studentId: Int) {
        requestJson(
            "/api/bathroom-queue/return",
            "POST",
            JSONObject()
                .put("class_name", className)
                .put("student_id", studentId)
        )
    }

    suspend fun clearBathroomQueue(className: String) {
        requestJson("/api/bathroom-queue/clear", "POST", JSONObject().put("class_name", className))
    }

    suspend fun requestEarlyExit(reason: String) {
        requestJson("/api/early-exit/request", "POST", JSONObject().put("reason", reason.ifBlank { "Permesso uscita anticipata" }))
    }

    suspend fun decideEarlyExit(requestId: Int, decision: String) {
        requestJson(
            "/api/early-exit/$requestId/decide",
            "POST",
            JSONObject().put("decision", decision)
        )
    }

    suspend fun getDevices(): List<EspDeviceInfo> {
        val res = requestJson("/api/devices")
        val arr = res.optJSONArray("devices") ?: JSONArray()
        return List(arr.length()) { i ->
            val d = arr.getJSONObject(i)
            val t = d.optJSONObject("telemetry") ?: JSONObject()
            val freeHeap = d.optLong("free_heap", 0L)
            EspDeviceInfo(
                deviceCode = d.optString("device_code", "--"),
                deviceName = d.optString("device_name", "--"),
                location = d.optString("location", "--"),
                fleetId = d.optString("fleet_id", "FLOTTA-AULE"),
                className = d.optString("class_name", ""),
                connectionState = d.optString("connection_state", d.optString("status", "offline")),
                isTampered = d.optInt("is_tampered", 0) == 1,
                tamperReason = d.optString("tamper_reason").ifBlank { null },
                rssi = d.optInt("rssi", 0),
                chipTempC = if (d.isNull("chip_temp_c")) null else d.optDouble("chip_temp_c"),
                batteryVoltage = d.optDouble("battery_voltage", 5.0),
                batteryLevel = d.optInt("battery_level", 100),
                powerSource = t.optString("power_source", "USB"),
                fwVersion = d.optString("fw_version", "--"),
                secondsAgo = if (d.isNull("seconds_ago")) null else d.optInt("seconds_ago"),
                freeHeapKb = if (freeHeap > 0) (freeHeap / 1024L).toInt() else null,
                uptimeSec = d.optLong("uptime_sec", 0L),
                httpLatencyMs = if (t.isNull("http_latency_ms")) null else t.optInt("http_latency_ms"),
                offlineQueueCount = t.optInt("offline_queue_count", 0),
                pn532Ok = if (t.isNull("pn532_ok")) null else t.optBoolean("pn532_ok"),
                localIp = t.optString("local_ip").ifBlank { null },
                wifiSsid = t.optString("wifi_ssid").ifBlank { null }
            )
        }
    }

    suspend fun sendDeviceCommand(deviceCode: String, command: String) {
        requestJson(
            "/api/devices/command",
            "POST",
            JSONObject().put("device_code", deviceCode).put("command", command)
        )
    }

    private fun parseUser(u: JSONObject): UserSession = UserSession(
        id = u.getInt("id"),
        username = u.optString("username", ""),
        name = u.optString("name", u.optString("full_name", "--")),
        role = u.optString("role", "studente"),
        className = u.optString("class_name", "5AEE"),
        deskId = u.optString("desk_id").ifBlank { null },
        mustChangePassword = u.optBoolean("must_change_password", false),
        canRemoteReboot = u.optBoolean("can_remote_reboot", false)
    )

    companion object {
        fun todayIso(): String = SimpleDateFormat("yyyy-MM-dd", Locale.ITALY).format(Date())
        fun nowTimeHm(): String = SimpleDateFormat("HH:mm", Locale.ITALY).format(Date())
    }
}
