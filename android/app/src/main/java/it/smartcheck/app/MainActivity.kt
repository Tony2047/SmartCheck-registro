package it.smartcheck.app

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import it.smartcheck.app.data.AppUpdateInfo
import it.smartcheck.app.data.SchoolEmergencyState
import it.smartcheck.app.data.SmartCheckApi
import it.smartcheck.app.data.TamperAlert
import it.smartcheck.app.data.UserSession
import it.smartcheck.app.notifications.AlertMonitorWorker
import it.smartcheck.app.notifications.AlertNotifier
import it.smartcheck.app.ui.components.EmergencyFullscreenTakeover
import it.smartcheck.app.ui.components.UpdateDialog
import it.smartcheck.app.ui.screens.ClassroomScreen
import it.smartcheck.app.ui.screens.HubScreen
import it.smartcheck.app.ui.screens.LoginScreen
import it.smartcheck.app.ui.theme.ScAccent
import it.smartcheck.app.ui.theme.ScBgChassis
import it.smartcheck.app.ui.theme.SmartCheckTheme
import it.smartcheck.app.updater.AppUpdater
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* handled */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Edge-to-Edge pulito con icone chiare su sfondo scuro — zero sovrapposizioni su Android 15 (S24 Ultra) e ogni telefono
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)

        AlertNotifier.ensureChannels(this)
        AlertMonitorWorker.schedule(this)
        requestNotificationPermissionIfNeeded()

        val api = SmartCheckApi(applicationContext)

        setContent {
            SmartCheckTheme {
                val scope = rememberCoroutineScope()
                var booting by remember { mutableStateOf(true) }
                var user by remember { mutableStateOf<UserSession?>(null) }
                var activeClass by remember { mutableStateOf<String?>(null) }

                // Stato Emergenza Intero Istituto + Antifurto ESP32
                var schoolEmergency by remember { mutableStateOf<SchoolEmergencyState?>(null) }
                var emergencyMinimized by remember { mutableStateOf(false) }
                var lastSeenEmTs by remember { mutableLongStateOf(0L) }
                var openRollcallTrigger by remember { mutableStateOf(false) }
                var tamperAlerts by remember { mutableStateOf<List<TamperAlert>>(emptyList()) }

                // Stato Auto-Updater In-App
                var pendingUpdate by remember { mutableStateOf<AppUpdateInfo?>(null) }
                var isDownloadingUpdate by remember { mutableStateOf(false) }
                var downloadProgress by remember { mutableIntStateOf(0) }
                var updateError by remember { mutableStateOf<String?>(null) }
                var needsInstallPerm by remember { mutableStateOf(false) }

                fun checkForAppUpdates(showNoUpdateToast: Boolean) {
                    scope.launch {
                        runCatching { api.checkAppUpdate() }
                            .onSuccess { info ->
                                if (info != null && AppUpdater.isUpdateAvailable(info.versionCode)) {
                                    pendingUpdate = info
                                    updateError = null
                                    needsInstallPerm = !AppUpdater.canInstallApks(this@MainActivity)
                                } else if (showNoUpdateToast) {
                                    Toast.makeText(
                                        this@MainActivity,
                                        "SmartCheck è già aggiornato (v${BuildConfig.VERSION_NAME})",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                            }
                            .onFailure {
                                if (showNoUpdateToast) {
                                    Toast.makeText(
                                        this@MainActivity,
                                        "Verifica aggiornamenti fallita: ${it.message}",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                            }
                    }
                }

                suspend fun pollSecurityAndEmergencies(curUser: UserSession) {
                    runCatching { api.getActiveEmergency() }.onSuccess { em ->
                        schoolEmergency = em
                        if (em != null && em.startedTs != lastSeenEmTs) {
                            lastSeenEmTs = em.startedTs
                            emergencyMinimized = false
                        } else if (em == null) {
                            lastSeenEmTs = 0L
                            emergencyMinimized = false
                        }
                    }
                    if (curUser.isStaff) {
                        runCatching { api.getTamperAlerts() }.onSuccess { tamperAlerts = it }
                    } else {
                        tamperAlerts = emptyList()
                    }
                }

                // Boot: ripristina sessione cookie + check aggiornamenti
                LaunchedEffect(Unit) {
                    checkForAppUpdates(showNoUpdateToast = false)
                    val me = api.me()
                    user = me
                    if (me != null && !me.isStaff) {
                        activeClass = me.className
                    }
                    booting = false
                }

                // Polling continuo Emergenze Intero Istituto + Tamper ESP32 quando autenticato
                LaunchedEffect(user) {
                    val u = user ?: return@LaunchedEffect
                    while (true) {
                        pollSecurityAndEmergencies(u)
                        delay(4500L)
                    }
                }

                Box(modifier = Modifier.fillMaxSize().background(ScBgChassis)) {
                    if (booting) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .windowInsetsPadding(WindowInsets.safeDrawing),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(color = ScAccent)
                        }
                    } else if (user == null) {
                        LoginScreen(
                            api = api,
                            onLoggedIn = { logged ->
                                user = logged
                                activeClass = if (logged.isStaff) null else logged.className
                            }
                        )
                    } else if (activeClass == null && user!!.isStaff) {
                        HubScreen(
                            api = api,
                            user = user!!,
                            emergency = schoolEmergency,
                            tamperAlerts = tamperAlerts,
                            onSelectClass = { activeClass = it },
                            onExpandEmergency = { emergencyMinimized = false },
                            onRefreshEmergency = { scope.launch { user?.let { pollSecurityAndEmergencies(it) } } },
                            onResetTamper = {
                                scope.launch {
                                    runCatching { api.resetAllTamperAlerts() }
                                    user?.let { pollSecurityAndEmergencies(it) }
                                }
                            },
                            onCheckUpdates = { checkForAppUpdates(showNoUpdateToast = true) },
                            onLogout = {
                                scope.launch {
                                    api.logout()
                                    user = null
                                    activeClass = null
                                    schoolEmergency = null
                                    tamperAlerts = emptyList()
                                }
                            }
                        )
                    } else {
                        ClassroomScreen(
                            api = api,
                            user = user!!,
                            className = activeClass ?: user!!.className,
                            emergency = schoolEmergency,
                            openRollcallImmediately = openRollcallTrigger,
                            onConsumedRollcallRequest = { openRollcallTrigger = false },
                            onBackToHub = { activeClass = null },
                            onExpandEmergency = { emergencyMinimized = false },
                            onRefreshEmergency = { scope.launch { user?.let { pollSecurityAndEmergencies(it) } } },
                            onCheckUpdates = { checkForAppUpdates(showNoUpdateToast = true) },
                            onLogout = {
                                scope.launch {
                                    api.logout()
                                    user = null
                                    activeClass = null
                                    schoolEmergency = null
                                    tamperAlerts = emptyList()
                                }
                            }
                        )
                    }

                    // Schermata Fullscreen Imponente Emergenza / Prova Intero Istituto
                    val curUser = user
                    val curEm = schoolEmergency
                    if (curUser != null && curEm != null && !emergencyMinimized) {
                        EmergencyFullscreenTakeover(
                            emergency = curEm,
                            user = curUser,
                            activeClass = activeClass ?: if (!curUser.isStaff) curUser.className else null,
                            onMinimize = { emergencyMinimized = true },
                            onSelectClassRollcall = { cls ->
                                emergencyMinimized = true
                                activeClass = cls
                                openRollcallTrigger = true
                            },
                            onCloseWholeSchool = {
                                scope.launch {
                                    runCatching { api.closeWholeSchoolEmergency() }
                                    pollSecurityAndEmergencies(curUser)
                                }
                            }
                        )
                    }

                    // Dialog Auto-Update In-App
                    pendingUpdate?.let { upd ->
                        UpdateDialog(
                            update = upd,
                            isDownloading = isDownloadingUpdate,
                            progressPct = downloadProgress,
                            errorMsg = updateError,
                            needsInstallPermission = needsInstallPerm,
                            onOpenPermissionSettings = {
                                AppUpdater.openUnknownSourcesSettings(this@MainActivity)
                                needsInstallPerm = false
                            },
                            onStartUpdate = {
                                if (!AppUpdater.canInstallApks(this@MainActivity)) {
                                    needsInstallPerm = true
                                    return@UpdateDialog
                                }
                                scope.launch {
                                    isDownloadingUpdate = true
                                    downloadProgress = 0
                                    updateError = null
                                    runCatching {
                                        AppUpdater.downloadApk(
                                            context = this@MainActivity,
                                            client = api.httpClient,
                                            apkUrl = upd.apkUrl,
                                            onProgress = { pct -> downloadProgress = pct }
                                        )
                                    }.onSuccess { apkFile ->
                                        isDownloadingUpdate = false
                                        AppUpdater.launchInstaller(this@MainActivity, apkFile)
                                    }.onFailure { err ->
                                        isDownloadingUpdate = false
                                        updateError = err.message ?: "Errore download aggiornamento"
                                    }
                                }
                            },
                            onDismiss = { pendingUpdate = null }
                        )
                    }
                }
            }
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}
