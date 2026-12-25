package it.smartcheck.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import it.smartcheck.app.data.DeptClasses
import it.smartcheck.app.data.SchoolEmergencyState
import it.smartcheck.app.data.SmartCheckApi
import it.smartcheck.app.data.TamperAlert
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
import it.smartcheck.app.ui.theme.ScRealBg
import it.smartcheck.app.ui.theme.ScRealSurface
import it.smartcheck.app.ui.theme.ScRed
import it.smartcheck.app.ui.theme.ScSurface
import it.smartcheck.app.ui.theme.ScSurface2
import it.smartcheck.app.ui.theme.ScTextSub
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HubScreen(
    api: SmartCheckApi,
    user: UserSession,
    emergency: SchoolEmergencyState?,
    tamperAlerts: List<TamperAlert>,
    onSelectClass: (String) -> Unit,
    onExpandEmergency: () -> Unit,
    onRefreshEmergency: () -> Unit,
    onResetTamper: () -> Unit,
    onCheckUpdates: () -> Unit,
    onLogout: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var schoolYear by remember { mutableStateOf("2026/2027") }
    var depts by remember { mutableStateOf<List<DeptClasses>>(emptyList()) }
    var search by remember { mutableStateOf("") }
    var showLaunchEmDialog by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        runCatching { api.getConfigClasses() }.onSuccess { (yr, list) ->
            schoolYear = yr
            depts = list
        }
    }

    val bgChassis = when {
        emergency == null -> ScBgChassis
        emergency.isDrill -> ScDrillBg
        else -> ScRealBg
    }
    val topBarBg = when {
        emergency == null -> ScSurface
        emergency.isDrill -> ScDrillSurface
        else -> ScRealSurface
    }

    Scaffold(
        containerColor = bgChassis,
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = topBarBg),
                title = {
                    Column {
                        Text(
                            text = "SECTOR HUB",
                            fontWeight = FontWeight.ExtraBold,
                            color = ScAccent,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${user.name} · A.S. $schoolYear",
                            style = MaterialTheme.typography.bodySmall,
                            color = ScTextSub,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                },
                actions = {
                    if (user.isAdminOrDir && emergency == null) {
                        TextButton(onClick = { showLaunchEmDialog = true }) {
                            Text("EMERG.", color = ScRed, fontWeight = FontWeight.Black, fontSize = 11.sp)
                        }
                    }
                    TextButton(onClick = onCheckUpdates) { Text("UPD", color = ScCyan, fontSize = 11.sp) }
                    TextButton(onClick = onLogout) { Text("ESCI", color = ScRed, fontSize = 11.sp) }
                }
            )
        }
    ) { pad ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(pad)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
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

            if (tamperAlerts.isNotEmpty()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = ScRed.copy(alpha = 0.22f)),
                    border = BorderStroke(1.5.dp, ScRed),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("ALLARME TAMPER ESP32", color = Color(0xFFFCA5A5), fontWeight = FontWeight.Black, fontSize = 11.sp)
                            Text(
                                tamperAlerts.joinToString(" · ") { "${it.deviceName} (${it.tamperReason})" },
                                color = Color.White,
                                fontSize = 12.sp
                            )
                        }
                        if (user.isAdminOrDir) {
                            TextButton(onClick = onResetTamper) {
                                Text("RESET", color = Color(0xFFFDE047), fontWeight = FontWeight.ExtraBold)
                            }
                        }
                    }
                }
            }

            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                placeholder = { Text("Filtra classe (es. 5AEE, 1AEE, 4AMM)...") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()
            )

            BoxWithConstraints(modifier = Modifier.weight(1f)) {
                val cols = when {
                    maxWidth < 330.dp -> 2
                    maxWidth < 560.dp -> 3
                    else -> 4
                }
                LazyColumn(
                    contentPadding = PaddingValues(bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    items(depts) { dept ->
                        val filtered = dept.classes.filter {
                            search.isBlank() || it.replace(" ", "").contains(search.replace(" ", ""), ignoreCase = true)
                        }
                        if (filtered.isNotEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    text = "${dept.dept} (${filtered.size})",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontFamily = FontFamily.Monospace,
                                    color = ScAccent,
                                    fontWeight = FontWeight.ExtraBold
                                )
                                filtered.chunked(cols).forEach { rowCls ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        rowCls.forEach { clsName ->
                                            Card(
                                                colors = CardDefaults.cardColors(containerColor = ScSurface2),
                                                border = BorderStroke(1.dp, ScBorder),
                                                shape = RoundedCornerShape(14.dp),
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .clickable { onSelectClass(clsName) }
                                            ) {
                                                Column(modifier = Modifier.padding(14.dp)) {
                                                    Text(
                                                        text = clsName,
                                                        style = MaterialTheme.typography.titleMedium,
                                                        fontWeight = FontWeight.ExtraBold,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                    Text(
                                                        text = "Apri →",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = ScTextSub
                                                    )
                                                }
                                            }
                                        }
                                        repeat(cols - rowCls.size) {
                                            Spacer(modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showLaunchEmDialog) {
        AlertDialog(
            onDismissRequest = { showLaunchEmDialog = false },
            containerColor = ScSurface,
            title = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = ScRed)
                    Text("Emergenza Intero Istituto", fontWeight = FontWeight.ExtraBold)
                }
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "L'allarme si attiva istantaneamente su tutte le 22 classi, Hub, LIM, App Android ed ESP32.",
                        style = MaterialTheme.typography.bodySmall,
                        color = ScTextSub
                    )
                    Button(
                        onClick = {
                            showLaunchEmDialog = false
                            scope.launch {
                                runCatching { api.startSchoolEmergency("drill", "ALL") }
                                onRefreshEmergency()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ScAmber, contentColor = ScAccentFg),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("AVVIA PROVA DI EVACUAZIONE", fontWeight = FontWeight.Black)
                    }
                    Button(
                        onClick = {
                            showLaunchEmDialog = false
                            scope.launch {
                                runCatching { api.startSchoolEmergency("real", "ALL") }
                                onRefreshEmergency()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ScRed, contentColor = Color.White),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("AVVIA EVACUAZIONE REALE", fontWeight = FontWeight.Black)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showLaunchEmDialog = false }) { Text("CHIUDI") }
            }
        )
    }
}
