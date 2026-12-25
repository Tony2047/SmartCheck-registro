package it.smartcheck.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import it.smartcheck.app.BuildConfig
import it.smartcheck.app.data.AppUpdateInfo
import it.smartcheck.app.ui.theme.ScAccent
import it.smartcheck.app.ui.theme.ScAccentFg
import it.smartcheck.app.ui.theme.ScCyan
import it.smartcheck.app.ui.theme.ScRed
import it.smartcheck.app.ui.theme.ScSurface
import it.smartcheck.app.ui.theme.ScTextSub

@Composable
fun UpdateDialog(
    update: AppUpdateInfo,
    isDownloading: Boolean,
    progressPct: Int,
    errorMsg: String?,
    needsInstallPermission: Boolean,
    onStartUpdate: () -> Unit,
    onOpenPermissionSettings: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = { if (!update.mandatory && !isDownloading) onDismiss() },
        containerColor = ScSurface,
        title = {
            Column {
                Text(
                    text = "NUOVO AGGIORNAMENTO RILEVATO",
                    style = MaterialTheme.typography.labelSmall,
                    color = ScCyan,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "SmartCheck v${update.versionName}",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.ExtraBold
                )
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Versione attuale: v${BuildConfig.VERSION_NAME} (#${BuildConfig.VERSION_CODE}) → Nuova: v${update.versionName} (#${update.versionCode})",
                    style = MaterialTheme.typography.bodySmall,
                    color = ScTextSub
                )
                Text(
                    text = update.changelog,
                    style = MaterialTheme.typography.bodyMedium
                )
                if (isDownloading) {
                    LinearProgressIndicator(
                        progress = { progressPct / 100f },
                        modifier = Modifier.fillMaxWidth(),
                        color = ScAccent
                    )
                    Text(
                        text = "Download APK in corso: $progressPct%",
                        style = MaterialTheme.typography.labelMedium,
                        color = ScAccent
                    )
                }
                if (needsInstallPermission) {
                    Text(
                        text = "Consenti 'Installa app sconosciute' per SmartCheck OS nelle impostazioni di Android, poi torna indietro e premi Aggiorna.",
                        style = MaterialTheme.typography.bodySmall,
                        color = ScCyan
                    )
                }
                if (!errorMsg.isNullOrBlank()) {
                    Text(
                        text = errorMsg,
                        style = MaterialTheme.typography.bodySmall,
                        color = ScRed
                    )
                }
            }
        },
        confirmButton = {
            if (needsInstallPermission) {
                Button(
                    onClick = onOpenPermissionSettings,
                    colors = ButtonDefaults.buttonColors(containerColor = ScCyan, contentColor = ScAccentFg)
                ) {
                    Text("APRI PERMESSO", fontWeight = FontWeight.Bold)
                }
            } else {
                Button(
                    onClick = onStartUpdate,
                    enabled = !isDownloading,
                    colors = ButtonDefaults.buttonColors(containerColor = ScAccent, contentColor = ScAccentFg)
                ) {
                    Text(if (isDownloading) "SCARICO..." else "AGGIORNA ORA", fontWeight = FontWeight.ExtraBold)
                }
            }
        },
        dismissButton = {
            if (!update.mandatory && !isDownloading) {
                TextButton(onClick = onDismiss) {
                    Text("PIÙ TARDI", color = ScTextSub)
                }
            }
        }
    )
}
