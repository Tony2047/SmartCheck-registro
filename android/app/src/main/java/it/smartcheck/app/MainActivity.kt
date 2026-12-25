package it.smartcheck.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import it.smartcheck.app.notifications.AlertMonitorWorker
import it.smartcheck.app.notifications.AlertNotifier
import it.smartcheck.app.updater.AppUpdater
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var lastBackMs = 0L

    private val virtualAppUrl: String
        get() = "${BuildConfig.BASE_URL.trimEnd('/')}/__sc_mobile_app__"

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* handled */ }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)

        AlertNotifier.ensureChannels(this)
        AlertMonitorWorker.schedule(this)
        requestNotificationPermissionIfNeeded()

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#08090C"))
        }

        // Applica ESATTAMENTE gli inset di sistema (status bar, fotocamera punch-hole, barra gesture e tastiera IME)
        // così su S24 Ultra (Android 15) e su ogni smartphone NON c'è MAI nessuna sovrapposizione!
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars()
                    or WindowInsetsCompat.Type.displayCutout()
                    or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#08090C"))
            overScrollMode = WebView.OVER_SCROLL_NEVER

            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                cacheMode = WebSettings.LOAD_DEFAULT
                mediaPlaybackRequiresUserGesture = false
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                textZoom = 100
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                userAgentString = "$userAgentString SmartCheckFieldOS/${BuildConfig.VERSION_NAME}"
            }

            addJavascriptInterface(NativeBridge(), "SmartCheckNative")

            webChromeClient = WebChromeClient()

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    val baseHost = Uri.parse(BuildConfig.BASE_URL).host
                    if (uri.host == baseHost && uri.path == "/__sc_mobile_app__") {
                        return try {
                            WebResourceResponse(
                                "text/html",
                                "UTF-8",
                                200,
                                "OK",
                                mapOf("Cache-Control" to "no-store"),
                                assets.open("mobile_app.html")
                            )
                        } catch (_: Exception) {
                            null
                        }
                    }
                    return null
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val baseHost = Uri.parse(BuildConfig.BASE_URL).host
                    if (uri.host == baseHost) return false
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {}
                    return true
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    syncCookiesForBackgroundWorker()
                }
            }
        }

        rootContainer.addView(webView)
        setContentView(rootContainer)
        ViewCompat.requestApplyInsets(rootContainer)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(window.__handleAndroidBack ? window.__handleAndroidBack() : false)"
                ) { res ->
                    if (res != "true") {
                        val now = System.currentTimeMillis()
                        if (now - lastBackMs < 2000L) {
                            finish()
                        } else {
                            lastBackMs = now
                            Toast.makeText(this@MainActivity, "Premi di nuovo Indietro per uscire", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
            }
        })

        webView.loadUrl(virtualAppUrl)
    }

    override fun onPause() {
        super.onPause()
        syncCookiesForBackgroundWorker()
    }

    override fun onDestroy() {
        stopVibration()
        super.onDestroy()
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

    private fun syncCookiesForBackgroundWorker() {
        try {
            CookieManager.getInstance().flush()
            val cookieStr = CookieManager.getInstance().getCookie(BuildConfig.BASE_URL)
            if (!cookieStr.isNullOrBlank()) {
                getSharedPreferences(AlertMonitorWorker.PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(AlertMonitorWorker.KEY_COOKIE_HEADER, cookieStr)
                    .apply()
            }
        } catch (_: Exception) {}
    }

    private fun getVibrator(): Vibrator? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun triggerVibration(kind: String) {
        val vib = getVibrator() ?: return
        try {
            when (kind) {
                "stop" -> vib.cancel()
                "tap" -> vib.vibrate(VibrationEffect.createOneShot(18, VibrationEffect.DEFAULT_AMPLITUDE))
                "emergency" -> vib.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 450, 180, 450, 180, 650), 0))
                "tamper" -> vib.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 220, 120, 220, 120, 220), 0))
            }
        } catch (_: Exception) {}
    }

    private fun stopVibration() {
        try { getVibrator()?.cancel() } catch (_: Exception) {}
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun getVersionName(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun getVersionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun setTheme(theme: String) {
            runOnUiThread {
                val isLight = theme == "paper"
                val bgHex = when (theme) {
                    "paper" -> "#ECEAE3"
                    "em_drill" -> "#241302"
                    "em_real" -> "#260505"
                    else -> "#08090C"
                }
                val col = Color.parseColor(bgHex)
                rootContainer.setBackgroundColor(col)
                webView.setBackgroundColor(col)
                val ctrl = WindowInsetsControllerCompat(window, window.decorView)
                ctrl.isAppearanceLightStatusBars = isLight
                ctrl.isAppearanceLightNavigationBars = isLight
            }
        }

        @JavascriptInterface
        fun vibrate(kind: String) {
            triggerVibration(kind)
        }

        @JavascriptInterface
        fun syncCookies() {
            syncCookiesForBackgroundWorker()
        }

        @JavascriptInterface
        fun canUseBiometric(): Boolean {
            return try {
                val bm = BiometricManager.from(this@MainActivity)
                bm.canAuthenticate(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK
                        or BiometricManager.Authenticators.DEVICE_CREDENTIAL
                ) == BiometricManager.BIOMETRIC_SUCCESS
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun promptBiometric(title: String, subtitle: String) {
            runOnUiThread {
                try {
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
                            override fun onAuthenticationFailed() {}
                        }
                    )
                    val info = BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title.ifBlank { "Sblocca SmartCheck OS" })
                        .setSubtitle(subtitle.ifBlank { "Autenticazione biometrica richiesta" })
                        .setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                                or BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        )
                        .build()
                    prompt.authenticate(info)
                } catch (_: Exception) {
                    webView.evaluateJavascript("window.__onBiometricResult && window.__onBiometricResult(false);", null)
                }
            }
        }

        @JavascriptInterface
        fun startApkUpdate(apkUrl: String) {
            runOnUiThread {
                if (!AppUpdater.canInstallApks(this@MainActivity)) {
                    Toast.makeText(
                        this@MainActivity,
                        "Consenti 'Installa app sconosciute' per SmartCheck OS, poi torna indietro e premi di nuovo Aggiorna.",
                        Toast.LENGTH_LONG
                    ).show()
                    AppUpdater.openUnknownSourcesSettings(this@MainActivity)
                    webView.evaluateJavascript("window.__onApkNeedsPermission && window.__onApkNeedsPermission();", null)
                    return@runOnUiThread
                }
                lifecycleScope.launch {
                    runCatching {
                        AppUpdater.downloadApk(this@MainActivity, apkUrl) { pct ->
                            webView.evaluateJavascript("window.__onApkProgress && window.__onApkProgress($pct);", null)
                        }
                    }.onSuccess { apkFile ->
                        webView.evaluateJavascript("window.__onApkDone && window.__onApkDone();", null)
                        AppUpdater.launchInstaller(this@MainActivity, apkFile)
                    }.onFailure { err ->
                        val msg = (err.message ?: "Errore download APK").replace("'", "").replace("\n", " ")
                        webView.evaluateJavascript("window.__onApkError && window.__onApkError('$msg');", null)
                    }
                }
            }
        }
    }
}
