package it.smartcheck.app.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import it.smartcheck.app.data.SchoolEmergencyState
import it.smartcheck.app.data.UserSession
import it.smartcheck.app.ui.theme.ScDrillAccent
import it.smartcheck.app.ui.theme.ScDrillBg
import it.smartcheck.app.ui.theme.ScEmerald
import it.smartcheck.app.ui.theme.ScRealAccent
import it.smartcheck.app.ui.theme.ScRealBg
import kotlinx.coroutines.delay
import java.util.Locale

@Composable
fun rememberEmergencyElapsedText(startedTs: Long): String {
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(startedTs) {
        while (true) {
            nowMs = System.currentTimeMillis()
            delay(1000L)
        }
    }
    val sec = ((nowMs - startedTs).coerceAtLeast(0L) / 1000L).toInt()
    val mm = sec / 60
    val ss = sec % 60
    return String.format(Locale.ITALY, "%02d:%02d", mm, ss)
}

@Composable
fun EmergencyCompactBanner(
    emergency: SchoolEmergencyState,
    user: UserSession,
    onExpand: () -> Unit,
    onCloseSchool: () -> Unit
) {
    val isDrill = emergency.isDrill
    val bgColor = if (isDrill) Color(0xFFB45309) else Color(0xFFB91C1C)
    val borderColor = if (isDrill) Color(0xFFFDE047) else Color(0xFFFCA5A5)
    val timerTxt = rememberEmergencyElapsedText(emergency.startedTs)
    val totalCls = emergency.allClasses.size.coerceAtLeast(22)
    val repCnt = emergency.classReports.size

    Card(
        colors = CardDefaults.cardColors(containerColor = bgColor),
        border = BorderStroke(2.dp, borderColor),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onExpand() }
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = Color.Yellow)
                    Column {
                        Text(
                            text = if (isDrill) "PROVA DI EVACUAZIONE · ISTITUTO" else "EVACUAZIONE REALE · ISTITUTO",
                            color = Color.White,
                            fontWeight = FontWeight.Black,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "$repCnt/$totalCls classi al sicuro · Tocca per schermata",
                            color = Color.White.copy(alpha = 0.9f),
                            fontSize = 11.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                Surface(
                    color = Color.Black.copy(alpha = 0.45f),
                    shape = RoundedCornerShape(10.dp)
                ) {
                    Text(
                        text = timerTxt,
                        color = Color(0xFFFDE047),
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Black,
                        fontSize = 15.sp,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                    )
                }
            }

            if (user.isAdminOrDir) {
                Button(
                    onClick = onCloseSchool,
                    colors = ButtonDefaults.buttonColors(containerColor = Color.Black, contentColor = Color(0xFFFDE047)),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("CESSATO ALLARME — CHIUDI TUTTA LA SCUOLA", fontWeight = FontWeight.ExtraBold, fontSize = 11.sp)
                }
            }
        }
    }
}

@Composable
fun EmergencyFullscreenTakeover(
    emergency: SchoolEmergencyState,
    user: UserSession,
    activeClass: String?,
    onMinimize: () -> Unit,
    onSelectClassRollcall: (String) -> Unit,
    onCloseWholeSchool: () -> Unit
) {
    val isDrill = emergency.isDrill
    val topCol = if (isDrill) Color(0xFFD97706) else Color(0xFFDC2626)
    val botCol = if (isDrill) ScDrillBg else ScRealBg
    val accentCol = if (isDrill) ScDrillAccent else ScRealAccent
    val timerTxt = rememberEmergencyElapsedText(emergency.startedTs)
    val classes = emergency.allClasses
    val totalCls = classes.size.coerceAtLeast(22)
    val repCnt = emergency.classReports.size

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(topCol, botCol, Color(0xFF0A0604))))
            .windowInsetsPadding(WindowInsets.safeDrawing)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // Top controls
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    color = if (isDrill) Color(0xFFFBBF24) else Color.White,
                    shape = RoundedCornerShape(20.dp)
                ) {
                    Text(
                        text = if (isDrill) "ESERCITAZIONE ISTITUTO" else "ALLARME REALE",
                        color = if (isDrill) Color.Black else Color(0xFF991B1B),
                        fontWeight = FontWeight.Black,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                    )
                }
                OutlinedButton(
                    onClick = onMinimize,
                    border = BorderStroke(1.5.dp, Color.White.copy(alpha = 0.6f))
                ) {
                    Text("PAGINA SOTTO", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 11.sp)
                }
            }

            Icon(
                imageVector = Icons.Default.Warning,
                contentDescription = null,
                tint = Color(0xFFFDE047),
                modifier = Modifier.height(54.dp)
            )

            Text(
                text = if (isDrill) "PROVA DI EVACUAZIONE\nINTERO ISTITUTO" else "EVACUAZIONE REALE\nINTERO ISTITUTO",
                color = Color.White,
                fontWeight = FontWeight.Black,
                fontSize = 26.sp,
                lineHeight = 30.sp,
                textAlign = TextAlign.Center
            )

            Text(
                text = if (isDrill) {
                    "Esercitazione ufficiale (${emergency.source}). Uscire in fila ordinata senza zaini verso il Punto di Raccolta."
                } else {
                    "EMERGENZA REALE (${emergency.source}). Abbandonare subito l'edificio senza zaini e raggiungere il Punto di Raccolta."
                },
                color = Color.White.copy(alpha = 0.92f),
                fontSize = 13.sp,
                textAlign = TextAlign.Center
            )

            // KPI row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.Black.copy(alpha = 0.45f)),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text("CRONOMETRO", color = Color.White.copy(alpha = 0.7f), fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                        Text(timerTxt, color = Color(0xFFFDE047), fontSize = 30.sp, fontWeight = FontWeight.Black, fontFamily = FontFamily.Monospace)
                    }
                }
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.Black.copy(alpha = 0.45f)),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(14.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text("CLASSI AL SICURO", color = Color.White.copy(alpha = 0.7f), fontSize = 10.sp, fontFamily = FontFamily.Monospace)
                        Text("$repCnt/$totalCls", color = Color.White, fontSize = 30.sp, fontWeight = FontWeight.Black, fontFamily = FontFamily.Monospace)
                    }
                }
            }

            if (user.isStaff && !activeClass.isNullOrBlank()) {
                Button(
                    onClick = { onSelectClassRollcall(activeClass) },
                    colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Color.Black),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().height(50.dp)
                ) {
                    Text("APRI CONTRAPPELLO CLASSE $activeClass", fontWeight = FontWeight.Black, fontSize = 13.sp)
                }
            }

            if (user.isAdminOrDir) {
                Button(
                    onClick = onCloseWholeSchool,
                    colors = ButtonDefaults.buttonColors(containerColor = Color.Black, contentColor = Color(0xFFFDE047)),
                    border = BorderStroke(1.5.dp, Color(0xFFFDE047)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) {
                    Text("CESSATO ALLARME — CHIUDI TUTTA LA SCUOLA", fontWeight = FontWeight.Black, fontSize = 12.sp)
                }
            }

            // Tabellone classi istituto responsive
            if (classes.isNotEmpty()) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.Black.copy(alpha = 0.42f)),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.2f)),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = "STATO TUTTE LE CLASSI DELL'ISTITUTO",
                            color = Color(0xFFFDE047),
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace
                        )
                        BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                            val cols = when {
                                maxWidth < 340.dp -> 3
                                maxWidth < 540.dp -> 4
                                else -> 6
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                classes.chunked(cols).forEach { row ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        row.forEach { cls ->
                                            val rep = emergency.classReports[cls]
                                            val tileBg = when {
                                                rep == null -> Color.Black.copy(alpha = 0.45f)
                                                rep.missingCount > 0 -> Color(0x99DC2626)
                                                else -> Color(0x7710B981)
                                            }
                                            val tileBorder = when {
                                                rep == null -> accentCol.copy(alpha = 0.45f)
                                                rep.missingCount > 0 -> Color(0xFFFCA5A5)
                                                else -> ScEmerald
                                            }
                                            Card(
                                                colors = CardDefaults.cardColors(containerColor = tileBg),
                                                border = BorderStroke(1.dp, tileBorder),
                                                shape = RoundedCornerShape(10.dp),
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .clickable(enabled = user.isStaff) { onSelectClassRollcall(cls) }
                                            ) {
                                                Column(
                                                    modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp, horizontal = 4.dp),
                                                    horizontalAlignment = Alignment.CenterHorizontally
                                                ) {
                                                    Text(cls, color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    Text(
                                                        text = when {
                                                            rep == null -> "IN CORSO"
                                                            rep.missingCount > 0 -> "${rep.missingCount} DISP."
                                                            else -> "✓ ${rep.safeCount}/${rep.totalPresent}"
                                                        },
                                                        color = Color.White.copy(alpha = 0.9f),
                                                        fontSize = 9.sp,
                                                        fontFamily = FontFamily.Monospace,
                                                        maxLines = 1
                                                    )
                                                }
                                            }
                                        }
                                        repeat(cols - row.size) {
                                            Spacer(modifier = Modifier.weight(1f))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(12.dp))
        }
    }
}
