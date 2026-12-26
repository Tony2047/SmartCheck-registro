package it.smartcheck.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.print.PrintAttributes
import android.print.PrintManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import it.smartcheck.app.audio.AlarmAudioEngine
import it.smartcheck.app.notifications.AlertMonitorWorker
import it.smartcheck.app.notifications.AlertNotifier
import it.smartcheck.app.updater.AppUpdater
import it.smartcheck.app.widget.SmartCheckWidgetProvider
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var nfcAdapter: NfcAdapter? = null
    private var nfcPendingIntent: PendingIntent? = null
    private var nfcReaderActive: Boolean = false
    private var nfcReceiverRegistered: Boolean = false
    private var isResumedNow: Boolean = false

    private val nfcStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != NfcAdapter.ACTION_ADAPTER_STATE_CHANGED) return
            val state = intent.getIntExtra(NfcAdapter.EXTRA_ADAPTER_STATE, NfcAdapter.STATE_OFF)
            if (state == NfcAdapter.STATE_ON || state == NfcAdapter.STATE_OFF) {
                runOnUiThread {
                    if (isResumedNow) refreshNfcReaderMode() else {
                        nfcReaderActive = false
                        notifyJsNfcState()
                    }
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)

        AlertNotifier.ensureChannels(this)
        requestNotificationPermissionIfNeeded()

        val prefs = getSharedPreferences(AlertMonitorWorker.PREFS_NAME, Context.MODE_PRIVATE)
        val eco = prefs.getBoolean(AlertMonitorWorker.KEY_ECO_MODE, false)
        AlertMonitorWorker.schedule(this, eco)

        nfcAdapter = NfcAdapter.getDefaultAdapter(this)
        if (nfcAdapter != null) {
            val intent = Intent(this, javaClass).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            nfcPendingIntent = PendingIntent.getActivity(this, 0, intent, flags)
        }
        try {
            val nfcFilter = IntentFilter(NfcAdapter.ACTION_ADAPTER_STATE_CHANGED)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(nfcStateReceiver, nfcFilter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(nfcStateReceiver, nfcFilter)
            }
            nfcReceiverRegistered = true
        } catch (_: Throwable) {
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#08090C"))
        }

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val sys = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val bottom = maxOf(sys.bottom, ime.bottom)
            v.setPadding(sys.left, sys.top, sys.right, bottom)
            insets
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#08090C"))
        }
        root.addView(webView)
        setContentView(root)

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            userAgentString = "$userAgentString SmartCheckFieldOS/${BuildConfig.VERSION_NAME}"
        }

        webView.addJavascriptInterface(NativeBridge(), "SmartCheckNative")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("SmartCheck OS")
                    .setMessage(message ?: "")
                    .setPositiveButton("OK") { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("SmartCheck OS")
                    .setMessage(message ?: "")
                    .setPositiveButton("Conferma") { _, _ -> result?.confirm() }
                    .setNegativeButton("Annulla") { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                if (url.startsWith(BuildConfig.BASE_URL)) {
                    if (url.contains("/attachment/")) {
                        downloadAndOpenAttachment(url, "Circolare_SmartCheck.pdf")
                        return true
                    }
                    return false
                }
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    openInExternalBrowser(url)
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                syncSessionCookiesToWorker(null)
                handlePendingNotificationScreen(intent)
            }
        }

        val html = assets.open("mobile_app.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
        webView.loadDataWithBaseURL(
            "${BuildConfig.BASE_URL}/",
            html,
            "text/html",
            "UTF-8",
            null
        )

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript("(window.__handleAndroidBack ? window.__handleAndroidBack() : false)") { res ->
                    if (res != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })
    }

    private fun enableNfcReaderModeInternal(): Boolean {
        val adapter = NfcAdapter.getDefaultAdapter(this).also { nfcAdapter = it }
        if (adapter == null || !adapter.isEnabled) {
            nfcReaderActive = false
            return false
        }
        return try {
            val readerFlags = NfcAdapter.FLAG_READER_NFC_A or
                NfcAdapter.FLAG_READER_NFC_B or
                NfcAdapter.FLAG_READER_NFC_F or
                NfcAdapter.FLAG_READER_NFC_V or
                NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
            val extras = Bundle().apply {
                putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250)
            }
            adapter.enableReaderMode(this, { tag: Tag? ->
                val rawId = tag?.id ?: return@enableReaderMode
                if (rawId.isEmpty()) return@enableReaderMode
                val uidHex = rawId.joinToString("") { "%02X".format(it) }
                vibratePattern("tap")
                runOnUiThread {
                    if (::webView.isInitialized) {
                        webView.evaluateJavascript("window.__onNfcScanned && window.__onNfcScanned('$uidHex');", null)
                    }
                }
            }, readerFlags, extras)
            nfcReaderActive = true
            true
        } catch (_: Throwable) {
            try {
                val pi = nfcPendingIntent
                if (pi != null) {
                    adapter.enableForegroundDispatch(this, pi, null, null)
                    nfcReaderActive = true
                    true
                } else {
                    nfcReaderActive = false
                    false
                }
            } catch (_: Throwable) {
                nfcReaderActive = false
                false
            }
        }
    }

    private fun disableNfcReaderModeInternal() {
        val adapter = nfcAdapter ?: return
        try { adapter.disableReaderMode(this) } catch (_: Throwable) {}
        try { adapter.disableForegroundDispatch(this) } catch (_: Throwable) {}
        nfcReaderActive = false
    }

    private fun notifyJsNfcState() {
        if (!::webView.isInitialized) return
        val adapter = NfcAdapter.getDefaultAdapter(this).also { nfcAdapter = it }
        val avail = adapter != null
        val enabled = adapter?.isEnabled == true
        val active = enabled && nfcReaderActive
        webView.post {
            webView.evaluateJavascript(
                "window.__onNfcStateChanged && window.__onNfcStateChanged($avail, $enabled, $active);",
                null
            )
        }
    }

    private fun refreshNfcReaderMode(): Boolean {
        disableNfcReaderModeInternal()
        val ok = enableNfcReaderModeInternal()
        notifyJsNfcState()
        return ok
    }

    override fun onResume() {
        super.onResume()
        isResumedNow = true
        refreshNfcReaderMode()
        if (::webView.isInitialized) {
            webView.postDelayed({
                if (isResumedNow) {
                    if (!nfcReaderActive) enableNfcReaderModeInternal()
                    notifyJsNfcState()
                }
            }, 400)
        }
    }

    override fun onPause() {
        isResumedNow = false
        super.onPause()
        syncSessionCookiesToWorker(null)
        disableNfcReaderModeInternal()
    }

    override fun onDestroy() {
        if (nfcReceiverRegistered) {
            try { unregisterReceiver(nfcStateReceiver) } catch (_: Throwable) {}
            nfcReceiverRegistered = false
        }
        AlarmAudioEngine.stop(applicationContext)
        stopVibration()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNfcIntent(intent)
        handlePendingNotificationScreen(intent)
    }

    private fun handlePendingNotificationScreen(intent: Intent?) {
        val target = intent?.getStringExtra("open_screen") ?: return
        intent.removeExtra("open_screen")
        val safe = target.replace(Regex("[^a-z0-9_]"), "")
        if (safe.isNotEmpty()) {
            webView.postDelayed({
                webView.evaluateJavascript("window.__onNotificationRoute && window.__onNotificationRoute('$safe');", null)
            }, 600)
        }
    }

    private fun handleNfcIntent(intent: Intent?) {
        if (intent == null) return
        val action = intent.action ?: return
        if (action != NfcAdapter.ACTION_TAG_DISCOVERED &&
            action != NfcAdapter.ACTION_TECH_DISCOVERED &&
            action != NfcAdapter.ACTION_NDEF_DISCOVERED
        ) return

        val rawId: ByteArray? = intent.getByteArrayExtra(NfcAdapter.EXTRA_ID)
            ?: if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(NfcAdapter.EXTRA_TAG, Tag::class.java)?.id
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra<Tag>(NfcAdapter.EXTRA_TAG)?.id
            }

        if (rawId == null || rawId.isEmpty()) return
        val uidHex = rawId.joinToString("") { "%02X".format(it) }
        vibratePattern("tap")
        runOnUiThread {
            webView.evaluateJavascript("window.__onNfcScanned && window.__onNfcScanned('$uidHex');", null)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    1001
                )
            }
        }
    }

    private fun syncSessionCookiesToWorker(roleOverride: String?) {
        try {
            CookieManager.getInstance().flush()
            val cookies = CookieManager.getInstance().getCookie(BuildConfig.BASE_URL)
            val prefs = getSharedPreferences(AlertMonitorWorker.PREFS_NAME, Context.MODE_PRIVATE)
            val editor = prefs.edit()
            if (!cookies.isNullOrBlank()) {
                editor.putString(AlertMonitorWorker.KEY_SESSION_COOKIE, cookies)
            } else {
                editor.remove(AlertMonitorWorker.KEY_SESSION_COOKIE)
            }
            if (roleOverride != null) {
                editor.putString(AlertMonitorWorker.KEY_USER_ROLE, roleOverride)
            }
            editor.apply()
        } catch (_: Throwable) {
        }
    }

    private fun downloadAndOpenAttachment(rawUrl: String, fileName: String) {
        val fullUrl = if (rawUrl.startsWith("/")) "${BuildConfig.BASE_URL}$rawUrl" else rawUrl
        val cookie = CookieManager.getInstance().getCookie(BuildConfig.BASE_URL)
        runOnUiThread {
            Toast.makeText(this, "Apertura allegato in corso...", Toast.LENGTH_SHORT).show()
        }
        lifecycleScope.launch {
            try {
                val (file, mime) = AppUpdater.downloadAuthenticatedFile(
                    this@MainActivity,
                    fullUrl,
                    cookie,
                    fileName
                )
                runOnUiThread {
                    try {
                        AppUpdater.openFileWithViewer(this@MainActivity, file, mime)
                    } catch (_: Throwable) {
                        Toast.makeText(this@MainActivity, "Nessuna app trovata per aprire $mime", Toast.LENGTH_LONG).show()
                    }
                }
            } catch (e: Throwable) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, e.message ?: "Errore apertura allegato", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun openInExternalBrowser(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: Throwable) {
            Toast.makeText(this, "Impossibile aprire il link", Toast.LENGTH_SHORT).show()
        }
    }

    private fun getVibrator(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun stopVibration() {
        try {
            getVibrator()?.cancel()
        } catch (_: Throwable) {
        }
    }

    private fun vibratePattern(kind: String) {
        try {
            val vib = getVibrator() ?: return
            if (kind == "stop") {
                vib.cancel()
                return
            }
            when (kind) {
                "emergency" -> {
                    val timings = longArrayOf(0, 600, 260, 600, 260)
                    vib.vibrate(VibrationEffect.createWaveform(timings, 0))
                }
                "tamper" -> {
                    val timings = longArrayOf(0, 180, 100, 180, 100, 180, 320)
                    vib.vibrate(VibrationEffect.createWaveform(timings, 0))
                }
                else -> {
                    vib.vibrate(VibrationEffect.createOneShot(22, VibrationEffect.DEFAULT_AMPLITUDE))
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun applySystemBarColors(mode: String) {
        runOnUiThread {
            val (topHex, navHex, lightBars) = when (mode) {
                "paper" -> Triple("#F7F6F2", "#ECEAE3", true)
                "em_real" -> Triple("#450A0A", "#1A0505", false)
                "em_drill" -> Triple("#451A03", "#241404", false)
                else -> Triple("#111318", "#08090C", false)
            }
            @Suppress("DEPRECATION")
            window.statusBarColor = Color.parseColor(topHex)
            @Suppress("DEPRECATION")
            window.navigationBarColor = Color.parseColor(navHex)
            val ctrl = WindowInsetsControllerCompat(window, window.decorView)
            ctrl.isAppearanceLightStatusBars = lightBars
            ctrl.isAppearanceLightNavigationBars = lightBars
        }
    }

    private fun escapeJs(msg: String): String {
        return msg.replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", " ")
            .replace("\r", "")
    }

    inner class NativeBridge {

        @JavascriptInterface
        fun getVersionName(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun getVersionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun setTheme(mode: String) {
            applySystemBarColors(mode)
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }

        @JavascriptInterface
        fun vibrate(kind: String) {
            vibratePattern(kind)
        }

        @JavascriptInterface
        fun startAlarmAudio(kind: String) {
            AlarmAudioEngine.start(applicationContext, kind)
        }

        @JavascriptInterface
        fun testAlarmAudio(kind: String) {
            AlarmAudioEngine.testShort(applicationContext, kind, 3200L)
        }

        @JavascriptInterface
        fun stopAlarmAudio() {
            AlarmAudioEngine.stop(applicationContext)
            stopVibration()
        }

        @JavascriptInterface
        fun getAlarmVolumeInfo(): String = AlarmAudioEngine.getAlarmVolumeSummary(applicationContext)

        @JavascriptInterface
        fun syncCookies() {
            syncSessionCookiesToWorker(null)
        }

        @JavascriptInterface
        fun syncSessionRole(role: String) {
            syncSessionCookiesToWorker(role)
        }

        @JavascriptInterface
        fun clearSession() {
            try {
                CookieManager.getInstance().removeAllCookies(null)
                CookieManager.getInstance().flush()
                getSharedPreferences(AlertMonitorWorker.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(AlertMonitorWorker.KEY_SESSION_COOKIE)
                    .remove(AlertMonitorWorker.KEY_USER_ROLE)
                    .apply()
            } catch (_: Throwable) {
            }
        }

        @JavascriptInterface
        fun canUseBiometric(): Boolean {
            val bm = BiometricManager.from(this@MainActivity)
            return bm.canAuthenticate(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.BIOMETRIC_WEAK
            ) == BiometricManager.BIOMETRIC_SUCCESS
        }

        @JavascriptInterface
        fun promptBiometric(title: String, subtitle: String) {
            runOnUiThread {
                val executor = ContextCompat.getMainExecutor(this@MainActivity)
                val prompt = BiometricPrompt(
                    this@MainActivity,
                    executor,
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            webView.evaluateJavascript("window.__onBiometricResult && window.__onBiometricResult(true);", null)
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                            webView.evaluateJavascript("window.__onBiometricResult && window.__onBiometricResult(false);", null)
                        }

                        override fun onAuthenticationFailed() {
                        }
                    }
                )
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title.ifBlank { "Sblocca SmartCheck OS" })
                    .setSubtitle(subtitle)
                    .setNegativeButtonText("Usa password")
                    .setAllowedAuthenticators(
                        BiometricManager.Authenticators.BIOMETRIC_STRONG or
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                    )
                    .build()
                prompt.authenticate(info)
            }
        }

        @JavascriptInterface
        fun isNfcAvailable(): Boolean {
            val a = NfcAdapter.getDefaultAdapter(this@MainActivity).also { nfcAdapter = it }
            return a != null
        }

        @JavascriptInterface
        fun isNfcEnabled(): Boolean {
            val a = NfcAdapter.getDefaultAdapter(this@MainActivity).also { nfcAdapter = it }
            return a?.isEnabled == true
        }

        @JavascriptInterface
        fun isNfcReaderActive(): Boolean = isNfcEnabled() && nfcReaderActive

        @JavascriptInterface
        fun refreshNfcReader(): Boolean {
            var ok = false
            val latch = java.util.concurrent.CountDownLatch(1)
            runOnUiThread {
                try { ok = refreshNfcReaderMode() } finally { latch.countDown() }
            }
            try { latch.await(800, java.util.concurrent.TimeUnit.MILLISECONDS) } catch (_: Throwable) {}
            return ok
        }

        @JavascriptInterface
        fun openNfcSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_NFC_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (_: Throwable) {
                    try {
                        startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    } catch (_: Throwable) {
                    }
                }
            }
        }

        @JavascriptInterface
        fun isBatteryOptimizationIgnored(): Boolean {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
            return pm.isIgnoringBatteryOptimizations(packageName)
        }

        @JavascriptInterface
        fun requestIgnoreBatteryOptimization() {
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                } catch (_: Throwable) {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (_: Throwable) {
                    }
                }
            }
        }

        @JavascriptInterface
        fun setEcoMode(enabled: Boolean) {
            val prefs = getSharedPreferences(AlertMonitorWorker.PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putBoolean(AlertMonitorWorker.KEY_ECO_MODE, enabled).apply()
            AlertMonitorWorker.schedule(this@MainActivity, enabled)
        }

        @JavascriptInterface
        fun openAttachment(relativeUrl: String, fileName: String) {
            downloadAndOpenAttachment(relativeUrl, fileName)
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                val full = if (url.startsWith("/")) "${BuildConfig.BASE_URL}$url" else url
                openInExternalBrowser(full)
            }
        }

        @JavascriptInterface
        fun updateWidgetData(badge: String, title: String, subtitle: String, detail: String, isEmergency: Boolean) {
            try {
                SmartCheckWidgetProvider.saveAndUpdate(applicationContext, badge, title, subtitle, detail, isEmergency)
            } catch (_: Throwable) {
            }
        }

        private var printWebView: WebView? = null

        @JavascriptInterface
        fun printHtmlDocument(title: String, htmlContent: String) {
            runOnUiThread {
                try {
                    val safeTitle = if (title.isBlank()) "SmartCheck_Documento" else title.take(80)
                    val pwv = WebView(this@MainActivity)
                    pwv.settings.javaScriptEnabled = false
                    pwv.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView, url: String) {
                            try {
                                val pm = getSystemService(Context.PRINT_SERVICE) as PrintManager
                                val adapter = view.createPrintDocumentAdapter(safeTitle)
                                pm.print(safeTitle, adapter, PrintAttributes.Builder().build())
                            } catch (e: Throwable) {
                                Toast.makeText(this@MainActivity, "Errore stampa PDF: ${e.message}", Toast.LENGTH_SHORT).show()
                            }
                            printWebView = null
                        }
                    }
                    printWebView = pwv
                    pwv.loadDataWithBaseURL(null, htmlContent, "text/html; charset=utf-8", "UTF-8", null)
                } catch (e: Throwable) {
                    Toast.makeText(this@MainActivity, "Stampa PDF non disponibile: ${e.message}", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun copyToClipboard(text: String) {
            runOnUiThread {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("SmartCheck", text))
            }
        }

        @JavascriptInterface
        fun startApkUpdate(apkUrl: String) {
            if (!AppUpdater.canInstallPackages(this@MainActivity)) {
                runOnUiThread {
                    Toast.makeText(
                        this@MainActivity,
                        "Consenti 'Installa app sconosciute' per SmartCheck OS, poi torna indietro e premi di nuovo Aggiorna.",
                        Toast.LENGTH_LONG
                    ).show()
                    AppUpdater.openInstallPermissionSettings(this@MainActivity)
                    webView.evaluateJavascript("window.__onApkNeedsPermission && window.__onApkNeedsPermission();", null)
                }
                return
            }

            lifecycleScope.launch {
                try {
                    val file = AppUpdater.downloadApk(this@MainActivity, apkUrl) { pct ->
                        runOnUiThread {
                            webView.evaluateJavascript("window.__onApkProgress && window.__onApkProgress($pct);", null)
                        }
                    }
                    runOnUiThread {
                        webView.evaluateJavascript("window.__onApkDone && window.__onApkDone();", null)
                        AppUpdater.launchInstaller(this@MainActivity, file)
                    }
                } catch (e: Throwable) {
                    val safeMsg = escapeJs(e.message ?: "Errore aggiornamento")
                    runOnUiThread {
                        webView.evaluateJavascript("window.__onApkError && window.__onApkError('$safeMsg');", null)
                    }
                }
            }
        }
    }
}
