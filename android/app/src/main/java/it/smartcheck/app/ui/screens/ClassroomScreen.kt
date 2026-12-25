package it.smartcheck.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.filled.Wc
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import it.smartcheck.app.data.AgendaItem
import it.smartcheck.app.data.ClassBundle
import it.smartcheck.app.data.EspDeviceInfo
import it.smartcheck.app.data.NoticeItem
import it.smartcheck.app.data.SchoolEmergencyState
import it.smartcheck.app.data.SmartCheckApi
import it.smartcheck.app.data.StudentRow
import it.smartcheck.app.data.UserSession
import it.smartcheck.app.ui.components.EmergencyCompactBanner
import it.smartcheck.app.ui.theme.ScAccent
import it.smartcheck.app.ui.theme.ScAccentFg
import it.smartcheck.app.ui.theme.ScAmber
import it.smartcheck.app.ui.theme.ScBgChassis
import it.smartcheck.app.ui.theme.ScBorder
import it.smartcheck.app.ui.theme.ScCyan
import it.smartcheck.app.ui.theme.ScDrillBg
import it.smartcheck.app.ui.theme.ScDrillSurface
import it.smartcheck.app.ui.theme.ScEmerald
import it.smartcheck.app.ui.theme.ScInset
import it.smartcheck.app.ui.theme.ScRealBg
import it.smartcheck.app.ui.theme.ScRealSurface
import it.smartcheck.app.ui.theme.ScRed
import it.smartcheck.app.ui.theme.ScSurface
import it.smartcheck.app.ui.theme.ScSurface2
import it.smartcheck.app.ui.theme.ScTextSub
import it.smartcheck.app.ui.theme.ScViolet
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ClassroomScreen(
    api: SmartCheckApi,
    user: UserSession,
    className: String,
    emergency: SchoolEmergencyState?,
    openRollcallImmediately: Boolean = false,
    onConsumedRollcallRequest: () -> Unit = {},
    onBackToHub: () -> Unit,
    onExpandEmergency: () -> Unit,
    onRefreshEmergency: () -> Unit,
    onCheckUpdates: () -> Unit,
    onLogout: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var tab by remember { mutableIntStateOf(0) } // 0=Aula, 1=WC/Uscite, 2=Orario, 3=Avvisi/Agenda, 4=ESP32
    var bundle by remember { mutableStateOf<ClassBundle?>(null) }
    var devices by remember { mutableStateOf<List<EspDeviceInfo>>(emptyList()) }
    var statusDialogStudent by remember { mutableStateOf<StudentRow?>(null) }
    var feedbackBanner by remember { mutableStateOf<String?>(null) }
    var showRollcallDialog by remember { mutableStateOf(false) }
    var showLaunchEmDialog by remember { mutableStateOf(false) }

    LaunchedEffect(openRollcallImmediately) {
        if (openRollcallImmediately && emergency != null && user.isStaff) {
            showRollcallDialog = true
            onConsumedRollcallRequest()
        }
    }

    suspend fun refreshClass() {
        runCatching { api.getClassBundle(className) }
            .onSuccess { bundle = it }
            .onFailure { feedbackBanner = it.message }
    }

    suspend fun refreshEsp() {
        if (!user.isAdmin) return
        runCatching { api.getDevices() }.onSuccess { devices = it }
    }

    LaunchedEffect(className, tab) {
        refreshClass()
        if (tab == 4 && user.isAdmin) refreshEsp()
        while (true) {
            delay(if (tab == 4) 2500L else 6000L)
            if (tab == 4 && user.isAdmin) refreshEsp() else refreshClass()
        }
    }

    val bgChassis = when {
        emergency == null -> ScBgChassis
        emergency.isDrill -> ScDrillBg
        else -> ScRealBg
    }
    val barSurface = when {
        emergency == null -> ScSurface
        emergency.isDrill -> ScDrillSurface
        else -> ScRealSurface
    }

    Scaffold(
        containerColor = bgChassis,
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = barSurface),
                navigationIcon = {
                    if (user.isStaff) {
                        IconButton(onClick = onBackToHub) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Hub")
                        }
                    }
                },
                title = {
                    Column {
                        Text(
                            text = className,
                            fontWeight = FontWeight.ExtraBold,
                            color = ScAccent,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = bundle?.timetable?.currentSubject ?: user.role.uppercase(),
                            style = MaterialTheme.typography.bodySmall,
                            color = ScTextSub,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                },
                actions = {
                    if (emergency != null && user.isStaff) {
                        TextButton(onClick = { showRollcallDialog = true }) {
                            Text("APP.", color = Color(0xFFFDE047), fontWeight = FontWeight.Black, fontSize = 11.sp)
                        }
                    } else if (user.isAdminOrDir) {
                        IconButton(onClick = { showLaunchEmDialog = true }) {
                            Icon(Icons.Default.Warning, contentDescription = "Emergenza", tint = ScRed)
                        }
                    }
                    IconButton(onClick = { scope.launch { refreshClass(); refreshEsp(); onRefreshEmergency() } }) {
                        Icon(Icons.Default.Refresh, contentDescription = "Aggiorna", tint = ScAccent)
                    }
                    TextButton(onClick = onCheckUpdates) { Text("UPD", color = ScCyan, fontSize = 11.sp) }
                    if (!user.isStaff) {
                        TextButton(onClick = onLogout) { Text("ESCI", color = ScRed, fontSize = 11.sp) }
                    }
                }
            )
        },
        bottomBar = {
            NavigationBar(containerColor = barSurface) {
                NavigationBarItem(
                    selected = tab == 0,
                    onClick = { tab = 0 },
                    icon = { Icon(Icons.Default.Group, null) },
                    label = { Text("Aula", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                )
                NavigationBarItem(
                    selected = tab == 1,
                    onClick = { tab = 1 },
                    icon = { Icon(Icons.Default.Wc, null) },
                    label = { Text("WC/Usc.", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                )
                NavigationBarItem(
                    selected = tab == 2,
                    onClick = { tab = 2 },
                    icon = { Icon(Icons.Default.Schedule, null) },
                    label = { Text("Orario", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                )
                NavigationBarItem(
                    selected = tab == 3,
                    onClick = { tab = 3 },
                    icon = { Icon(Icons.Default.Campaign, null) },
                    label = { Text("Agenda", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                )
                if (user.isAdmin) {
                    NavigationBarItem(
                        selected = tab == 4,
                        onClick = { tab = 4 },
                        icon = { Icon(Icons.Default.Memory, null) },
                        label = { Text("ESP32", maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    )
                }
            }
        }
    ) { pad ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(pad)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (emergency != null) {
                EmergencyCompactBanner(
                    emergency = emergency,
                    user = user,
                    onExpand = onExpandEmergency,
                    onCloseSchool = {
                        scope.launch {
                            runCatching { api.closeWholeSchoolEmergency() }
                            onRefreshEmergency()
                        }
                    }
                )
            }

            if (!feedbackBanner.isNullOrBlank()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = ScSurface2),
                    border = BorderStroke(1.dp, ScCyan.copy(alpha = 0.45f)),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(feedbackBanner!!, style = MaterialTheme.typography.bodySmall, color = ScCyan, modifier = Modifier.weight(1f))
                        TextButton(onClick = { feedbackBanner = null }) { Text("OK") }
                    }
                }
            }

            when (tab) {
                0 -> AulaTab(
                    bundle = bundle,
                    isStaff = user.isStaff,
                    onStudentClick = { if (user.isStaff) statusDialogStudent = it }
                )
                1 -> WcAndExitsTab(
                    bundle = bundle,
                    user = user,
                    className = className,
                    onJoinQueue = {
                        scope.launch {
                            runCatching { api.joinBathroomQueue(user) }
                                .onSuccess { feedbackBanner = "Prenotato in coda bagno"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    },
                    onLeaveQueue = {
                        scope.launch {
                            runCatching { api.leaveBathroomQueue(user.id, className) }
                                .onSuccess { feedbackBanner = "Rimosso dalla coda"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    },
                    onStartBathroom = {
                        scope.launch {
                            runCatching { api.startBathroomTurn(className, user.id) }
                                .onSuccess { feedbackBanner = "Uscita bagno avviata"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    },
                    onReturnBathroom = {
                        scope.launch {
                            runCatching { api.returnFromBathroom(className, user.id) }
                                .onSuccess { feedbackBanner = "Rientro in aula registrato"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    },
                    onClearQueue = {
                        scope.launch {
                            runCatching { api.clearBathroomQueue(className) }
                                .onSuccess { feedbackBanner = "Coda bagno svuotata"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    },
                    onRequestEarlyExit = { reason ->
                        scope.launch {
                            runCatching { api.requestEarlyExit(reason) }
                                .onSuccess { feedbackBanner = "Richiesta uscita inviata ai docenti"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    },
                    onDecideExit = { reqId, decision ->
                        scope.launch {
                            runCatching { api.decideEarlyExit(reqId, decision) }
                                .onSuccess { feedbackBanner = "Decisione salvata"; refreshClass() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    }
                )
                2 -> TimetableTab(bundle = bundle)
                3 -> AgendaAndNoticesTab(bundle = bundle)
                4 -> EspTelemetryTab(
                    devices = devices,
                    onCommand = { code, cmd ->
                        scope.launch {
                            runCatching { api.sendDeviceCommand(code, cmd) }
                                .onSuccess { feedbackBanner = "Comando $cmd accodato su $code"; refreshEsp() }
                                .onFailure { feedbackBanner = it.message }
                        }
                    }
                )
            }
        }
    }

    // Dialog cambio stato studente (Staff)
    statusDialogStudent?.let { stu ->
        val options = listOf(
            "presente" to "PRESENTE",
            "bagno" to "BAGNO",
            "ritardo" to "RITARDO",
            "seconda_ora" to "2° ORA",
            "uscita_anticipata" to "USCITA ANT.",
            "fuori_aula" to "FUORI AULA",
            "uscita_casa" to "A CASA",
            "assente" to "ASSENTE"
        )
        AlertDialog(
            onDismissRequest = { statusDialogStudent = null },
            containerColor = ScSurface,
            title = { Text(stu.fullName, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    options.chunked(2).forEach { pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                            pair.forEach { (key, label) ->
                                Button(
                                    onClick = {
                                        statusDialogStudent = null
                                        scope.launch {
                                            runCatching { api.setAttendance(stu.id, className, key) }
                                                .onSuccess { refreshClass() }
                                                .onFailure { feedbackBanner = it.message }
                                        }
                                    },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = if (stu.status == key) ScAccent else ScSurface2,
                                        contentColor = if (stu.status == key) ScAccentFg else Color.White
                                    ),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 10.dp),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text(label, fontSize = 11.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { statusDialogStudent = null }) { Text("CHIUDI") }
            }
        )
    }

    // Dialog Avvio Emergenza da classe (Admin / Dirigente)
    if (showLaunchEmDialog) {
        AlertDialog(
            onDismissRequest = { showLaunchEmDialog = false },
            containerColor = ScSurface,
            title = { Text("Emergenza Intero Istituto", fontWeight = FontWeight.ExtraBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Scegli la modalità da attivare simultaneamente su tutta la scuola:",
                        style = MaterialTheme.typography.bodySmall,
                        color = ScTextSub
                    )
                    Button(
                        onClick = {
                            showLaunchEmDialog = false
                            scope.launch {
                                runCatching { api.startSchoolEmergency("drill", className) }
                                onRefreshEmergency()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ScAmber, contentColor = ScAccentFg),
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("PROVA DI EVACUAZIONE", fontWeight = FontWeight.Black) }
                    Button(
                        onClick = {
                            showLaunchEmDialog = false
                            scope.launch {
                                runCatching { api.startSchoolEmergency("real", className) }
                                onRefreshEmergency()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ScRed, contentColor = Color.White),
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("EVACUAZIONE REALE", fontWeight = FontWeight.Black) }
                }
            },
            confirmButton = { TextButton(onClick = { showLaunchEmDialog = false }) { Text("CHIUDI") } }
        )
    }

    // Dialog Contrappello Punto di Raccolta Nativo
    if (showRollcallDialog && emergency != null) {
        val presentStudents = remember(bundle) {
            bundle?.students.orEmpty().filter {
                it.status in listOf("presente", "bagno", "ritardo", "seconda_ora", "fuori_aula")
            }
        }
        var safeIds by remember(showRollcallDialog) { mutableStateOf(emptySet<Int>()) }
        var notes by remember(showRollcallDialog) { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showRollcallDialog = false },
            containerColor = ScSurface,
            title = {
                Column {
                    Text(
                        text = if (emergency.isDrill) "CONTRAPPELLO PROVA · $className" else "CONTRAPPELLO REALE · $className",
                        fontWeight = FontWeight.ExtraBold,
                        color = if (emergency.isDrill) ScAmber else ScRed
                    )
                    Text(
                        text = "Al sicuro: ${safeIds.size}/${presentStudents.size}",
                        style = MaterialTheme.typography.bodySmall,
                        color = ScEmerald,
                        fontFamily = FontFamily.Monospace
                    )
                }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { safeIds = presentStudents.map { it.id }.toSet() },
                            modifier = Modifier.weight(1f)
                        ) { Text("SPUNTA TUTTI", fontSize = 11.sp) }
                        OutlinedButton(
                            onClick = { safeIds = emptySet() },
                            modifier = Modifier.weight(1f)
                        ) { Text("AZZERA", fontSize = 11.sp) }
                    }
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().weight(1f, fill = false),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        if (presentStudents.isEmpty()) {
                            item { Text("Nessun presente registrato oggi in $className.", color = ScTextSub, style = MaterialTheme.typography.bodySmall) }
                        }
                        items(presentStudents, key = { it.id }) { s ->
                            val checked = s.id in safeIds
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        safeIds = if (checked) safeIds - s.id else safeIds + s.id
                                    }
                                    .padding(vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Checkbox(
                                    checked = checked,
                                    onCheckedChange = { safeIds = if (checked) safeIds - s.id else safeIds + s.id },
                                    colors = CheckboxDefaults.colors(checkedColor = ScEmerald)
                                )
                                Text(s.fullName, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                    OutlinedTextField(
                        value = notes,
                        onValueChange = { notes = it },
                        label = { Text("Note punto di raccolta (opz.)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = {
                            val missing = presentStudents.filter { it.id !in safeIds }.map { it.fullName }
                            showRollcallDialog = false
                            scope.launch {
                                runCatching {
                                    api.submitEmergencyClassReport(
                                        className = className,
                                        mode = emergency.mode,
                                        safeCount = safeIds.size,
                                        totalPresent = presentStudents.size,
                                        missingNames = missing,
                                        assemblyPoint = "Cortile Nord — Zona A",
                                        notes = notes,
                                        closeWholeSchool = false
                                    )
                                }.onSuccess {
                                    feedbackBanner = "Verbale $className inviato (${safeIds.size}/${presentStudents.size} al sicuro)"
                                    onRefreshEmergency()
                                }.onFailure { feedbackBanner = it.message }
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ScAccent, contentColor = ScAccentFg),
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("INVIA VERBALE CLASSE $className", fontWeight = FontWeight.ExtraBold) }

                    if (user.isAdminOrDir) {
                        Button(
                            onClick = {
                                val missing = presentStudents.filter { it.id !in safeIds }.map { it.fullName }
                                showRollcallDialog = false
                                scope.launch {
                                    runCatching {
                                        api.submitEmergencyClassReport(
                                            className = className,
                                            mode = emergency.mode,
                                            safeCount = safeIds.size,
                                            totalPresent = presentStudents.size,
                                            missingNames = missing,
                                            assemblyPoint = "Cortile Nord — Zona A",
                                            notes = notes,
                                            closeWholeSchool = true
                                        )
                                    }.onSuccess {
                                        feedbackBanner = "Cessato Allarme dichiarato per l'intero istituto"
                                        onRefreshEmergency()
                                    }.onFailure { feedbackBanner = it.message }
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = ScRed, contentColor = Color.White),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("INVIA & CESSATO ALLARME ISTITUTO", fontWeight = FontWeight.Black) }
                    }
                }
            },
            dismissButton = {
                TextButton(onClick = { showRollcallDialog = false }) { Text("CHIUDI") }
            }
        )
    }
}

private fun statusColor(status: String): Color = when (status) {
    "presente" -> ScEmerald
    "bagno" -> ScCyan
    "ritardo" -> ScAmber
    "seconda_ora" -> ScViolet
    "uscita_anticipata" -> Color(0xFFEAB308)
    "uscita_casa" -> Color(0xFF14B8A6)
    "fuori_aula" -> Color(0xFF6366F1)
    else -> ScRed
}

@Composable
private fun AulaTab(bundle: ClassBundle?, isStaff: Boolean, onStudentClick: (StudentRow) -> Unit) {
    var search by remember { mutableStateOf("") }
    val allStudents = bundle?.students.orEmpty()
    val students = allStudents.filter {
        search.isBlank() || it.fullName.contains(search, ignoreCase = true)
    }
    val presentCnt = allStudents.count { it.status in listOf("presente", "bagno", "ritardo", "seconda_ora", "fuori_aula") }
    val absentCnt = allStudents.count { it.status == "assente" }

    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        KpiPill("PRESENTI", "$presentCnt/${allStudents.size}", ScEmerald, Modifier.weight(1f))
        KpiPill("ASSENTI", "$absentCnt", ScRed, Modifier.weight(1f))
        KpiPill("CODA WC", "${bundle?.bathroomQueue?.size ?: 0}", ScCyan, Modifier.weight(1f))
    }

    OutlinedTextField(
        value = search,
        onValueChange = { search = it },
        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
        placeholder = { Text("Cerca studente...") },
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth()
    )

    bundle?.watchdogAlerts.orEmpty().forEach { alert ->
        Card(
            colors = CardDefaults.cardColors(containerColor = ScRed.copy(alpha = 0.16f)),
            border = BorderStroke(1.dp, ScAmber.copy(alpha = 0.5f)),
            shape = RoundedCornerShape(12.dp)
        ) {
            Text(
                text = "WATCHDOG: ${alert.message}",
                color = ScAmber,
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(10.dp)
            )
        }
    }

    LazyColumn(
        contentPadding = PaddingValues(bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        items(students, key = { it.id }) { stu ->
            val col = statusColor(stu.status)
            Card(
                colors = CardDefaults.cardColors(containerColor = ScSurface2),
                border = BorderStroke(1.dp, col.copy(alpha = 0.35f)),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(enabled = isStaff) { onStudentClick(stu) }
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                        Text(
                            text = stu.fullName,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${stu.deskId ?: "Senza banco"} · ${stu.firstIn ?: stu.time}",
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace,
                            color = ScTextSub
                        )
                    }
                    Surface(
                        color = col.copy(alpha = 0.16f),
                        shape = RoundedCornerShape(8.dp)
                    ) {
                        Text(
                            text = stu.status.replace("_", " ").uppercase(),
                            color = col,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 11.sp,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun WcAndExitsTab(
    bundle: ClassBundle?,
    user: UserSession,
    className: String,
    onJoinQueue: () -> Unit,
    onLeaveQueue: () -> Unit,
    onStartBathroom: () -> Unit,
    onReturnBathroom: () -> Unit,
    onClearQueue: () -> Unit,
    onRequestEarlyExit: (String) -> Unit,
    onDecideExit: (Int, String) -> Unit
) {
    var exitReason by remember { mutableStateOf("Permesso famiglia") }
    val students = bundle?.students.orEmpty()
    val occupant = students.firstOrNull { it.status == "bagno" }
    val q = bundle?.bathroomQueue.orEmpty()
    val myQueueIdx = q.indexOfFirst { it.studentId == user.id }
    val iAmInBathroom = occupant?.id == user.id

    LazyColumn(
        contentPadding = PaddingValues(bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("CODA BAGNO SMART", color = ScCyan, fontWeight = FontWeight.ExtraBold, style = MaterialTheme.typography.labelLarge)
                if (user.isStaff && q.isNotEmpty()) {
                    TextButton(onClick = onClearQueue) { Text("SVUOTA", color = ScRed, fontSize = 11.sp) }
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ScSurface2),
                border = BorderStroke(1.dp, if (occupant != null) ScCyan else ScEmerald),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text("STATO BAGNO", style = MaterialTheme.typography.labelSmall, color = ScTextSub, fontFamily = FontFamily.Monospace)
                        Text(
                            text = occupant?.fullName ?: "LIBERO",
                            fontWeight = FontWeight.ExtraBold,
                            color = if (occupant != null) ScCyan else ScEmerald
                        )
                    }
                    if (occupant != null) {
                        Text("dalle ${occupant.time}", color = ScCyan, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                }
            }
        }

        if (!user.isStaff) {
            item {
                when {
                    iAmInBathroom -> {
                        Button(
                            onClick = onReturnBathroom,
                            colors = ButtonDefaults.buttonColors(containerColor = ScEmerald, contentColor = ScAccentFg),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("CONFERMA RIENTRO IN AULA", fontWeight = FontWeight.ExtraBold) }
                    }
                    myQueueIdx == 0 && occupant == null -> {
                        Button(
                            onClick = onStartBathroom,
                            colors = ButtonDefaults.buttonColors(containerColor = ScAccent, contentColor = ScAccentFg),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("È IL TUO TURNO — VAI IN BAGNO", fontWeight = FontWeight.ExtraBold) }
                    }
                    myQueueIdx >= 0 -> {
                        OutlinedButton(
                            onClick = onLeaveQueue,
                            border = BorderStroke(1.dp, ScRed),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("SEI #${myQueueIdx + 1}° IN CODA — ANNULLA", color = ScRed, fontWeight = FontWeight.Bold) }
                    }
                    else -> {
                        Button(
                            onClick = onJoinQueue,
                            colors = ButtonDefaults.buttonColors(containerColor = ScCyan, contentColor = ScAccentFg),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("PRENOTA CODA BAGNO", fontWeight = FontWeight.ExtraBold) }
                    }
                }
            }
        }

        if (q.isEmpty()) {
            item { Text("Nessuno in attesa in coda bagno.", color = ScTextSub, style = MaterialTheme.typography.bodySmall) }
        } else {
            items(q) { entry ->
                Card(colors = CardDefaults.cardColors(containerColor = ScSurface2), shape = RoundedCornerShape(12.dp)) {
                    Row(modifier = Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(entry.studentName, fontWeight = FontWeight.Bold)
                        Text(entry.bookedAt, color = ScCyan, fontFamily = FontFamily.Monospace)
                    }
                }
            }
        }

        item {
            Text(
                "RICHIESTE USCITA ANTICIPATA",
                color = ScAmber,
                fontWeight = FontWeight.ExtraBold,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.padding(top = 8.dp)
            )
        }

        if (!user.isStaff) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = ScSurface2),
                    border = BorderStroke(1.dp, ScBorder),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = exitReason,
                            onValueChange = { exitReason = it },
                            label = { Text("Motivo uscita anticipata") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = { onRequestEarlyExit(exitReason) },
                            colors = ButtonDefaults.buttonColors(containerColor = ScAmber, contentColor = ScAccentFg),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("INVIA RICHIESTA AI DOCENTI", fontWeight = FontWeight.ExtraBold) }
                    }
                }
            }
        }

        val exits = bundle?.earlyExitRequests.orEmpty()
        if (exits.isEmpty()) {
            item { Text("Nessuna richiesta di uscita oggi.", color = ScTextSub, style = MaterialTheme.typography.bodySmall) }
        } else {
            items(exits) { req ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = ScSurface2),
                    border = BorderStroke(1.dp, if (req.status == "pending") ScAmber.copy(alpha = 0.6f) else ScBorder),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${req.studentName} (${req.className})", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                            Text(req.status.uppercase(), color = if (req.status == "pending") ScAmber else ScEmerald, style = MaterialTheme.typography.labelSmall)
                        }
                        Text("${req.requestedAt} · ${req.reason}", color = ScTextSub, style = MaterialTheme.typography.bodySmall)
                        if (user.isStaff && req.status == "pending") {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Button(
                                    onClick = { onDecideExit(req.id, "approve_now") },
                                    colors = ButtonDefaults.buttonColors(containerColor = ScAccent, contentColor = ScAccentFg),
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                                    modifier = Modifier.weight(1f)
                                ) { Text("APPROVA", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold) }
                                Button(
                                    onClick = { onDecideExit(req.id, "approve_badge") },
                                    colors = ButtonDefaults.buttonColors(containerColor = ScCyan, contentColor = ScAccentFg),
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                                    modifier = Modifier.weight(1f)
                                ) { Text("BADGE", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold) }
                                Button(
                                    onClick = { onDecideExit(req.id, "reject") },
                                    colors = ButtonDefaults.buttonColors(containerColor = ScRed, contentColor = Color.White),
                                    contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                                    modifier = Modifier.weight(1f)
                                ) { Text("RIFIUTA", fontSize = 11.sp, fontWeight = FontWeight.ExtraBold) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TimetableTab(bundle: ClassBundle?) {
    val tt = bundle?.timetable
    if (tt == null) {
        Text("Orario non disponibile.", color = ScTextSub)
        return
    }
    val dayKeys = listOf("lun", "mar", "mer", "gio", "ven", "sab")
    var selectedDay by remember(tt.dayKey) {
        mutableStateOf(if (tt.dayKey in dayKeys) tt.dayKey else "lun")
    }
    val daySubjects = tt.weeklySchedule[selectedDay]
        ?: if (selectedDay == tt.dayKey) tt.todaySlots.map { it.subject } else emptyList()

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            "ORARIO ${tt.matchedClass} · dal ${tt.effectiveDate}",
            color = ScAccent,
            fontWeight = FontWeight.ExtraBold,
            fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.labelLarge
        )

        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(dayKeys) { dk ->
                FilterChip(
                    selected = selectedDay == dk,
                    onClick = { selectedDay = dk },
                    label = { Text(dk.uppercase(), fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold) }
                )
            }
        }

        LazyColumn(
            contentPadding = PaddingValues(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(tt.todaySlots) { slot ->
                val subj = daySubjects.getOrNull(slot.hour - 1).orEmpty().ifBlank { "—" }
                val isNow = selectedDay == tt.dayKey && tt.currentHour == slot.hour
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = if (isNow) ScAccent.copy(alpha = 0.16f) else ScSurface2
                    ),
                    border = BorderStroke(1.dp, if (isNow) ScAccent else ScBorder),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${slot.hour}ª ORA · ${slot.start}–${slot.end}", style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = ScTextSub)
                            Text(subj, fontWeight = FontWeight.Bold, color = if (isNow) ScAccent else Color.White)
                        }
                        if (isNow) {
                            Text("● IN CORSO", color = ScAccent, fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AgendaAndNoticesTab(bundle: ClassBundle?) {
    var mode by remember { mutableIntStateOf(0) } // 0 = Agenda, 1 = Circolari
    var selectedNotice by remember { mutableStateOf<NoticeItem?>(null) }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            FilterChip(
                selected = mode == 0,
                onClick = { mode = 0 },
                label = { Text("AGENDA (${bundle?.agenda?.size ?: 0})", fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold) }
            )
            FilterChip(
                selected = mode == 1,
                onClick = { mode = 1 },
                label = { Text("CIRCOLARI (${bundle?.notices?.size ?: 0})", fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold) }
            )
        }

        if (mode == 0) {
            val itemsList = bundle?.agenda.orEmpty()
            LazyColumn(contentPadding = PaddingValues(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (itemsList.isEmpty()) {
                    item { Text("Nessun impegno registrato in agenda.", color = ScTextSub, style = MaterialTheme.typography.bodySmall) }
                }
                items(itemsList, key = { it.id }) { item ->
                    val typeCol = when (item.type) {
                        "verifica" -> ScRed
                        "orale" -> ScViolet
                        "nota" -> ScCyan
                        else -> ScAmber
                    }
                    Card(
                        colors = CardDefaults.cardColors(containerColor = ScSurface2),
                        border = BorderStroke(1.dp, typeCol.copy(alpha = 0.4f)),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(item.subject, fontWeight = FontWeight.ExtraBold, color = Color.White, modifier = Modifier.weight(1f))
                                Text("${item.type.uppercase()} · ${item.date}", color = typeCol, fontFamily = FontFamily.Monospace, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                            Text(item.description, color = ScTextSub, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        } else {
            val notices = bundle?.notices.orEmpty()
            LazyColumn(contentPadding = PaddingValues(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (notices.isEmpty()) {
                    item { Text("Nessuna circolare in bacheca.", color = ScTextSub, style = MaterialTheme.typography.bodySmall) }
                }
                items(notices, key = { it.id }) { n ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = ScSurface2),
                        border = BorderStroke(1.dp, ScBorder),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { selectedNotice = n }
                    ) {
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(n.category.uppercase(), color = ScAmber, fontFamily = FontFamily.Monospace, fontSize = 10.sp, fontWeight = FontWeight.ExtraBold)
                                Text(n.date, color = ScTextSub, fontFamily = FontFamily.Monospace, fontSize = 10.sp)
                            }
                            Text(n.title, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(n.body, color = ScTextSub, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
    }

    selectedNotice?.let { n ->
        AlertDialog(
            onDismissRequest = { selectedNotice = null },
            containerColor = ScSurface,
            title = {
                Column {
                    Text("${n.category} · ${n.date}", color = ScAmber, fontSize = 11.sp, fontFamily = FontFamily.Monospace)
                    Text(n.title, fontWeight = FontWeight.ExtraBold)
                }
            },
            text = {
                LazyColumn {
                    item {
                        Text(n.body, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { selectedNotice = null }) { Text("CHIUDI") }
            }
        )
    }
}

@Composable
private fun EspTelemetryTab(
    devices: List<EspDeviceInfo>,
    onCommand: (String, String) -> Unit
) {
    LazyColumn(
        contentPadding = PaddingValues(bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        if (devices.isEmpty()) {
            item { Text("Nessun nodo ESP32 fisico rilevato.", color = ScTextSub) }
        }
        items(devices, key = { it.deviceCode }) { d ->
            val isOff = d.connectionState == "offline"
            val badgeCol = when {
                d.isTampered -> ScRed
                isOff -> ScRed
                d.connectionState == "stale" -> ScAmber
                else -> ScEmerald
            }
            Card(
                colors = CardDefaults.cardColors(containerColor = ScSurface2),
                border = BorderStroke(1.dp, badgeCol.copy(alpha = 0.5f)),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(d.deviceName, fontWeight = FontWeight.ExtraBold)
                            Text("${d.deviceCode} · FW ${d.fwVersion}", style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = ScTextSub)
                        }
                        Text(
                            text = if (d.isTampered) "TAMPER" else d.connectionState.uppercase(),
                            color = badgeCol,
                            fontWeight = FontWeight.ExtraBold,
                            fontFamily = FontFamily.Monospace,
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                    Text(
                        text = if (isOff) {
                            "Scollegato (${d.secondsAgo ?: 0}s fa)"
                        } else {
                            "Temp: ${d.chipTempC?.let { String.format(Locale.ITALY, "%.1f°C", it) } ?: "--"} · Wi-Fi: ${d.rssi} dBm · ${d.powerSource} ${String.format(Locale.ITALY, "%.2fV", d.batteryVoltage)}"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = FontFamily.Monospace,
                        color = ScCyan
                    )
                    Text(
                        text = "RAM: ${d.freeHeapKb ?: 0} KB · RTT: ${d.httpLatencyMs ?: 0} ms · Coda FS: ${d.offlineQueueCount} tap · IP: ${d.localIp ?: "--"}",
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = ScTextSub
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Button(
                            onClick = { onCommand(d.deviceCode, "PING") },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                            modifier = Modifier.weight(1f)
                        ) { Text("PING", fontSize = 11.sp) }
                        Button(
                            onClick = { onCommand(d.deviceCode, "REBOOT") },
                            colors = ButtonDefaults.buttonColors(containerColor = ScAmber, contentColor = ScAccentFg),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                            modifier = Modifier.weight(1f)
                        ) { Text("REBOOT", fontSize = 11.sp) }
                        Button(
                            onClick = { onCommand(d.deviceCode, if (d.isTampered) "CLEAR_TAMPER" else "OTA_UPDATE") },
                            colors = ButtonDefaults.buttonColors(containerColor = if (d.isTampered) ScEmerald else ScViolet, contentColor = if (d.isTampered) ScAccentFg else Color.White),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                            modifier = Modifier.weight(1f)
                        ) { Text(if (d.isTampered) "RESET" else "OTA", fontSize = 11.sp) }
                    }
                }
            }
        }
    }
}

@Composable
private fun KpiPill(title: String, value: String, color: Color, modifier: Modifier) {
    Card(
        colors = CardDefaults.cardColors(containerColor = ScSurface2),
        border = BorderStroke(1.dp, ScBorder),
        shape = RoundedCornerShape(14.dp),
        modifier = modifier
    ) {
        Column(modifier = Modifier.padding(10.dp)) {
            Text(title, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace, color = ScTextSub, maxLines = 1)
            Text(value, style = MaterialTheme.typography.titleMedium, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.ExtraBold, color = color, maxLines = 1)
        }
    }
}
