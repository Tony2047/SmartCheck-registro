package it.smartcheck.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import it.smartcheck.app.notifications.AlertMonitorWorker
import it.smartcheck.app.notifications.AlertNotifier
import it.smartcheck.app.ui.components.UpdateDialog
import it.smartcheck.app.ui.theme.ScAccent
import it.smartcheck.app.ui.theme.ScBgChassis
import it.smartcheck.app.ui.theme.ScTextSecondary
import it.smartcheck.app.ui.theme.SmartCheckTheme
import it.smartcheck.app.updater.AppUpdateInfo
import it.smartcheck.app.updater.AppUpdater
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream

class MainActivity : ComponentActivity() {

    private var webViewRef: WebView? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var lastBackPressedMs: Long = 0L

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val uris: Array<Uri>? = if (result.resultCode == RESULT_OK) {
            val data = result.data
            when {
                data == null -> null
                data.clipData != null -> {
                    val clip = data.clipData!!
                    Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                }
                data.data != null -> arrayOf(data.data!!)
                else -> null
            }
        } else {
            null
        }
        cb.onReceiveValue(uris)
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* handled */ }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        AlertNotifier.ensureChannels(this)
        AlertMonitorWorker.schedule(this)
        requestNotificationPermissionIfNeeded()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webViewRef
                if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressedMs < 2000L) {
                    finish()
                } else {
                    lastBackPressedMs = now
                    Toast.makeText(this@MainActivity, "Premi di nuovo Indietro per uscire", Toast.LENGTH_SHORT).show()
                }
            }
        })

        setContent {
            SmartCheckTheme {
                val scope = rememberCoroutineScope()
                var firstLoadFinished by remember { mutableStateOf(false) }
                var offlineError by remember { mutableStateOf<String?>(null) }

                var updateInfo by remember { mutableStateOf<AppUpdateInfo?>(null) }
                var showUpdateDialog by remember { mutableStateOf(false) }
                var downloadingApk by remember { mutableStateOf(false) }
                var downloadProgress by remember { mutableIntStateOf(0) }
                var updateError by remember { mutableStateOf<String?>(null) }

                LaunchedEffect(Unit) {
                    val remote = AppUpdater.fetchLatestRelease()
                    if (AppUpdater.isUpdateAvailable(remote)) {
                        updateInfo = remote
                        showUpdateDialog = true
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(ScBgChassis)
                ) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { ctx ->
                            val swipe = SwipeRefreshLayout(ctx).apply {
                                layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT
                                )
                                setColorSchemeColors(0xFFC8FF00.toInt(), 0xFF00E5FF.toInt())
                                setProgressBackgroundColorSchemeColor(0xFF111318.toInt())
                            }

                            val wv = WebView(ctx).apply {
                                layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT
                                )
                                setBackgroundColor(0xFF08090C.toInt())

                                CookieManager.getInstance().setAcceptCookie(true)
                                CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

                                settings.apply {
                                    javaScriptEnabled = true
                                    domStorageEnabled = true
                                    databaseEnabled = true
                                    cacheMode = WebSettings.LOAD_DEFAULT
                                    mediaPlaybackRequiresUserGesture = false
                                    allowFileAccess = false
                                    allowContentAccess = true
                                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                                    setSupportZoom(false)
                                    builtInZoomControls = false
                                    userAgentString = "$userAgentString SmartCheckAndroid/${BuildConfig.VERSION_NAME}"
                                }

                                addJavascriptInterface(SmartCheckJsBridge(), "SmartCheckNative")

                                webViewClient = object : WebViewClient() {
                                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                                        val uri = request?.url ?: return false
                                        val host = uri.host ?: return false
                                        val baseHost = Uri.parse(BuildConfig.BASE_URL).host ?: ""
                                        if (host == baseHost) return false
                                        try {
                                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                                        } catch (_: Exception) {}
                                        return true
                                    }

                                    override fun onPageFinished(view: WebView?, url: String?) {
                                        super.onPageFinished(view, url)
                                        swipe.isRefreshing = false
                                        firstLoadFinished = true
                                        syncSessionCookieForWorker()
                                        injectBlobDownloadHook(view)
                                    }

                                    override fun onReceivedError(
                                        view: WebView?,
                                        request: WebResourceRequest?,
                                        error: WebResourceError?
                                    ) {
                                        super.onReceivedError(view, request, error)
                                        if (request?.isForMainFrame == true) {
                                            swipe.isRefreshing = false
                                            firstLoadFinished = true
                                            offlineError = error?.description?.toString() ?: "Connessione Internet assente"
                                        }
                                    }
                                }

                                webChromeClient = object : WebChromeClient() {
                                    override fun onShowFileChooser(
                                        webView: WebView?,
                                        filePathCallback: ValueCallback<Array<Uri>>?,
                                        fileChooserParams: FileChooserParams?
                                    ): Boolean {
                                        this@MainActivity.filePathCallback?.onReceiveValue(null)
                                        this@MainActivity.filePathCallback = filePathCallback
                                        val intent = try {
                                            fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                                                addCategory(Intent.CATEGORY_OPENABLE)
                                                type = "*/*"
                                            }
                                        } catch (_: Exception) {
                                            Intent(Intent.ACTION_GET_CONTENT).apply {
                                                addCategory(Intent.CATEGORY_OPENABLE)
                                                type = "*/*"
                                            }
                                        }
                                        return try {
                                            fileChooserLauncher.launch(intent)
                                            true
                                        } catch (_: Exception) {
                                            this@MainActivity.filePathCallback = null
                                            false
                                        }
                                    }

                                    override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                                        android.app.AlertDialog.Builder(this@MainActivity)
                                            .setTitle("SmartCheck OS")
                                            .setMessage(message ?: "")
                                            .setPositiveButton("OK") { _, _ -> result?.confirm() }
                                            .setOnCancelListener { result?.cancel() }
                                            .show()
                                        return true
                                    }

                                    override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                                        android.app.AlertDialog.Builder(this@MainActivity)
                                            .setTitle("Conferma")
                                            .setMessage(message ?: "")
                                            .setPositiveButton("CONFERMA") { _, _ -> result?.confirm() }
                                            .setNegativeButton("ANNULLA") { _, _ -> result?.cancel() }
                                            .setOnCancelListener { result?.cancel() }
                                            .show()
                                        return true
                                    }

                                    override fun onJsPrompt(
                                        view: WebView?,
                                        url: String?,
                                        message: String?,
                                        defaultValue: String?,
                                        result: JsPromptResult?
                                    ): Boolean {
                                        val input = EditText(this@MainActivity).apply {
                                            setText(defaultValue ?: "")
                                        }
                                        android.app.AlertDialog.Builder(this@MainActivity)
                                            .setTitle("SmartCheck OS")
                                            .setMessage(message ?: "")
                                            .setView(input)
                                            .setPositiveButton("OK") { _, _ -> result?.confirm(input.text.toString()) }
                                            .setNegativeButton("ANNULLA") { _, _ -> result?.cancel() }
                                            .setOnCancelListener { result?.cancel() }
                                            .show()
                                        return true
                                    }
                                }

                                setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
                                    if (url.startsWith("blob:") || url.startsWith("data:")) {
                                        return@setDownloadListener
                                    }
                                    downloadProtectedUrl(url, userAgent, contentDisposition, mimeType)
                                }

                                loadUrl(BuildConfig.BASE_URL)
                            }

                            webViewRef = wv
                            swipe.addView(wv)
                            swipe.setOnChildScrollUpCallback { _, _ -> wv.scrollY > 0 }
                            swipe.setOnRefreshListener {
                                offlineError = null
                                wv.reload()
                            }
                            swipe
                        }
                    )

                    if (!firstLoadFinished) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(ScBgChassis),
                            contentAlignment = Alignment.Center
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(14.dp)
                            ) {
                                Text(
                                    text = "SMARTCHECK_",
                                    color = ScAccent,
                                    fontSize = 28.sp,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Black
                                )
                                CircularProgressIndicator(color = ScAccent)
                                Text(
                                    text = "FIELD OS ANDROID v${BuildConfig.VERSION_NAME}",
                                    color = ScTextSecondary,
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.Monospace
                                )
                            }
                        }
                    }

                    if (offlineError != null) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(ScBgChassis)
                                .padding(28.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Text(
                                    text = "CONNESSIONE ASSENTE",
                                    color = ScAccent,
                                    fontSize = 16.sp,
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.ExtraBold
                                )
                                Text(
                                    text = offlineError ?: "Impossibile raggiungere il server SmartCheck.",
                                    color = ScTextSecondary,
                                    fontSize = 13.sp,
                                    textAlign = TextAlign.Center
                                )
                                Spacer(modifier = Modifier.height(6.dp))
                                Button(
                                    onClick = {
                                        offlineError = null
                                        webViewRef?.loadUrl(BuildConfig.BASE_URL)
                                    },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = ScAccent,
                                        contentColor = ScBgChassis
                                    )
                                ) {
                                    Text(
                                        text = "RIPROVA",
                                        fontFamily = FontFamily.Monospace,
                                        fontWeight = FontWeight.ExtraBold
                                    )
                                }
                            }
                        }
                    }

                    val activeUpdate = updateInfo
                    if (showUpdateDialog && activeUpdate != null) {
                        UpdateDialog(
                            updateInfo = activeUpdate,
                            downloading = downloadingApk,
                            progress = downloadProgress,
                            errorText = updateError,
                            onDismiss = { showUpdateDialog = false },
                            onInstallClick = {
                                if (!AppUpdater.canInstallApks(this@MainActivity)) {
                                    Toast.makeText(
                                        this@MainActivity,
                                        "Abilita 'Installa app sconosciute' per SmartCheck OS e poi ripremi Aggiorna.",
                                        Toast.LENGTH_LONG
                                    ).show()
                                    AppUpdater.openUnknownSourcesSettings(this@MainActivity)
                                    return@UpdateDialog
                                }
                                updateError = null
                                downloadingApk = true
                                downloadProgress = 0
                                scope.launch {
                                    try {
                                        val apk = AppUpdater.downloadApk(
                                            context = this@MainActivity,
                                            apkUrl = activeUpdate.apkUrl,
                                            onProgress = { pct -> downloadProgress = pct }
                                        )
                                        downloadingApk = false
                                        AppUpdater.launchInstaller(this@MainActivity, apk)
                                    } catch (e: Exception) {
                                        downloadingApk = false
                                        updateError = e.message ?: "Errore durante il download dell'aggiornamento"
                                    }
                                }
                            }
                        )
                    }
                }
            }
        }
    }

    override fun onPause() {
        super.onPause()
        syncSessionCookieForWorker()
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

    private fun syncSessionCookieForWorker() {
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

    private fun downloadProtectedUrl(
        url: String,
        userAgent: String?,
        contentDisposition: String?,
        mimeType: String?
    ) {
        try {
            val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
            val cookie = CookieManager.getInstance().getCookie(url)
            val req = DownloadManager.Request(Uri.parse(url)).apply {
                setMimeType(mimeType ?: "application/octet-stream")
                if (!cookie.isNullOrBlank()) addRequestHeader("Cookie", cookie)
                if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                setTitle(fileName)
                setDescription("Download da SmartCheck OS")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(req)
            Toast.makeText(this, "Download avviato: $fileName", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Errore download: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    private fun injectBlobDownloadHook(view: WebView?) {
        val js = """
            (function() {
                if (window.__scNativeHooked) return;
                window.__scNativeHooked = true;
                document.addEventListener('click', function(ev) {
                    var a = ev.target && ev.target.closest ? ev.target.closest('a[download]') : null;
                    if (!a || !a.href || !a.href.startsWith('blob:')) return;
                    ev.preventDefault();
                    var fname = a.getAttribute('download') || 'smartcheck_export.txt';
                    fetch(a.href).then(function(r){ return r.blob(); }).then(function(b){
                        var reader = new FileReader();
                        reader.onloadend = function() {
                            var res = String(reader.result || '');
                            var parts = res.split(',');
                            if (parts.length === 2 && window.SmartCheckNative) {
                                window.SmartCheckNative.saveBase64File(fname, b.type || 'application/octet-stream', parts[1]);
                            }
                        };
                        reader.readAsDataURL(b);
                    }).catch(function(){});
                }, true);
            })();
        """.trimIndent()
        view?.evaluateJavascript(js, null)
    }

    inner class SmartCheckJsBridge {
        @JavascriptInterface
        fun saveBase64File(fileName: String, mimeType: String, base64Data: String) {
            try {
                val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "smartcheck_file.dat" }
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
                        put(MediaStore.MediaColumns.MIME_TYPE, mimeType.ifBlank { "application/octet-stream" })
                        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    if (uri != null) {
                        contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                    }
                } else {
                    val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    dir.mkdirs()
                    FileOutputStream(File(dir, safeName)).use { it.write(bytes) }
                }
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Salvato in Download: $safeName", Toast.LENGTH_LONG).show()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Errore salvataggio file: ${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }
}
