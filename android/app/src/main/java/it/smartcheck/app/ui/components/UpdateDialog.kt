package it.smartcheck.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import it.smartcheck.app.BuildConfig
import it.smartcheck.app.ui.theme.ScAccent
import it.smartcheck.app.ui.theme.ScBgChassis
import it.smartcheck.app.ui.theme.ScBgSurface
import it.smartcheck.app.ui.theme.ScRed
import it.smartcheck.app.ui.theme.ScTextPrimary
import it.smartcheck.app.ui.theme.ScTextSecondary
import it.smartcheck.app.updater.AppUpdateInfo

@Composable
fun UpdateDialog(
    updateInfo: AppUpdateInfo,
    downloading: Boolean,
    progress: Int,
    errorText: String?,
    onDismiss: () -> Unit,
    onInstallClick: () -> Unit
) {
    AlertDialog(
        onDismissRequest = { if (!updateInfo.mandatory && !downloading) onDismiss() },
        containerColor = ScBgSurface,
        shape = RoundedCornerShape(20.dp),
        title = {
            Column {
                Text(
                    text = "AGGIORNAMENTO DISPONIBILE",
                    color = ScAccent,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "SmartCheck OS v${updateInfo.versionName}",
                    color = ScTextPrimary,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.ExtraBold
                )
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Versione installata: v${BuildConfig.VERSION_NAME} (#${BuildConfig.VERSION_CODE}) -> Nuova: v${updateInfo.versionName} (#${updateInfo.versionCode})",
                    color = ScTextSecondary,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace
                )
                if (updateInfo.changelog.isNotBlank()) {
                    Text(
                        text = updateInfo.changelog,
                        color = ScTextPrimary,
                        fontSize = 13.sp
                    )
                }
                if (downloading) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        LinearProgressIndicator(
                            progress = { progress / 100f },
                            modifier = Modifier.fillMaxWidth().height(8.dp),
                            color = ScAccent,
                            trackColor = Color(0xFF1F2430)
                        )
                        Text(
                            text = "Download APK in corso... $progress%",
                            color = ScAccent,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
                if (!errorText.isNullOrBlank()) {
                    Text(
                        text = errorText,
                        color = ScRed,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace
                    )
                }
            }
        },
        confirmButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!updateInfo.mandatory && !downloading) {
                    OutlinedButton(onClick = onDismiss) {
                        Text("PIÙ TARDI", color = ScTextSecondary, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                    }
                }
                Button(
                    onClick = onInstallClick,
                    enabled = !downloading,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = ScAccent,
                        contentColor = ScBgChassis
                    )
                ) {
                    Text(
                        text = if (downloading) "SCARICANDO..." else "AGGIORNA ORA",
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 12.sp
                    )
                }
            }
        }
    )
}
