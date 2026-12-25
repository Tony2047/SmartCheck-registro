package it.smartcheck.app.data

data class AppUpdateInfo(
    val versionName: String,
    val versionCode: Int,
    val apkUrl: String,
    val changelog: String,
    val mandatory: Boolean,
    val updatedAt: String
)

data class UserSession(
    val id: Int,
    val username: String,
    val name: String,
    val role: String,
    val className: String,
    val deskId: String?,
    val mustChangePassword: Boolean,
    val canRemoteReboot: Boolean = false
) {
    val isStaff: Boolean get() = role != "studente"
    val isAdmin: Boolean get() = role == "admin"
    val isAdminOrDir: Boolean get() = role == "admin" || role == "dirigente"
}

data class DeptClasses(
    val dept: String,
    val badge: String,
    val accent: String,
    val classes: List<String>
)

data class StudentRow(
    val id: Int,
    val fullName: String,
    val deskId: String?,
    val status: String,
    val time: String,
    val firstIn: String?
)

data class QueueEntry(
    val id: Int,
    val studentId: Int,
    val studentName: String,
    val bookedAt: String
)

data class EarlyExitReq(
    val id: Int,
    val studentId: Int,
    val studentName: String,
    val className: String,
    val requestedAt: String,
    val reason: String,
    val status: String,
    val decidedBy: String?
)

data class TimetableSlot(
    val hour: Int,
    val start: String,
    val end: String,
    val subject: String
)

data class TimetableInfo(
    val matchedClass: String,
    val effectiveDate: String,
    val dayKey: String,
    val currentHour: Int?,
    val currentSubject: String?,
    val nextHour: Int?,
    val nextSubject: String?,
    val todaySlots: List<TimetableSlot>,
    val weeklySchedule: Map<String, List<String>> = emptyMap()
)

data class AgendaItem(
    val id: Int,
    val date: String,
    val subject: String,
    val type: String,
    val description: String
)

data class NoticeItem(
    val id: Int,
    val date: String,
    val category: String,
    val title: String,
    val body: String,
    val author: String
)

data class WatchdogAlert(
    val type: String,
    val severity: String,
    val studentId: Int?,
    val message: String
)

data class EmergencyClassReport(
    val className: String,
    val safeCount: Int,
    val totalPresent: Int,
    val missingCount: Int,
    val declaredBy: String,
    val declaredAt: String
)

data class SchoolEmergencyState(
    val active: Boolean,
    val mode: String, // "drill" or "real"
    val source: String,
    val triggeredAt: String,
    val startedTs: Long,
    val allClasses: List<String>,
    val classReports: Map<String, EmergencyClassReport>,
    val shouldSoundSiren: Boolean
) {
    val isDrill: Boolean get() = mode == "drill"
}

data class TamperAlert(
    val deviceCode: String,
    val deviceName: String,
    val location: String,
    val tamperReason: String
)

data class ClassBundle(
    val classId: String,
    val students: List<StudentRow>,
    val bathroomQueue: List<QueueEntry>,
    val earlyExitRequests: List<EarlyExitReq>,
    val timetable: TimetableInfo?,
    val watchdogAlerts: List<WatchdogAlert>,
    val agenda: List<AgendaItem>,
    val notices: List<NoticeItem>
)

data class EspDeviceInfo(
    val deviceCode: String,
    val deviceName: String,
    val location: String,
    val fleetId: String,
    val className: String,
    val connectionState: String,
    val isTampered: Boolean,
    val tamperReason: String?,
    val rssi: Int,
    val chipTempC: Double?,
    val batteryVoltage: Double,
    val batteryLevel: Int,
    val powerSource: String,
    val fwVersion: String,
    val secondsAgo: Int?,
    val freeHeapKb: Int?,
    val uptimeSec: Long,
    val httpLatencyMs: Int?,
    val offlineQueueCount: Int,
    val pn532Ok: Boolean?,
    val localIp: String?,
    val wifiSsid: String?
)
