package it.smartcheck.app.updater

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import it.smartcheck.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

object AppUpdater {

    private val client = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .build()

    fun canInstallPackages(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun openInstallPermissionSettings(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        }
    }

    suspend fun downloadApk(
        context: Context,
        apkUrl: String,
        onProgress: (Int) -> Unit
    ): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val outFile = File(dir, "smartcheck_update.apk")
        if (outFile.exists()) outFile.delete()

        val req = Request.Builder()
            .url(apkUrl)
            .header("User-Agent", "SmartCheckAndroid/${BuildConfig.VERSION_NAME}")
            .header("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
            .build()

        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Download APK fallito (HTTP ${resp.code})")
            }
            val ct = (resp.header("Content-Type") ?: "").lowercase()
            if (ct.contains("text/html")) {
                throw IllegalStateException("L'URL indicato restituisce una pagina web, non un file .apk diretto. Usa il link asset di GitHub Releases (.../releases/download/...).")
            }
            val body = resp.body ?: throw IllegalStateException("Risposta vuota dal server APK")
            val total = body.contentLength()
            var downloaded = 0L
            var lastPct = -1

            onProgress(2)
            body.byteStream().use { input ->
                FileOutputStream(outFile).use { output ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buf)
                        if (read == -1) break
                        output.write(buf, 0, read)
                        downloaded += read
                        val pct = if (total > 0) {
                            ((downloaded * 100L) / total).toInt().coerceIn(2, 99)
                        } else {
                            ((downloaded * 100L) / 4_500_000L).toInt().coerceIn(5, 95)
                        }
                        if (pct != lastPct) {
                            lastPct = pct
                            onProgress(pct)
                        }
                    }
                    output.flush()
                }
            }
            if (downloaded < 50_000L) {
                outFile.delete()
                throw IllegalStateException("File APK non valido o troppo piccolo ($downloaded byte)")
            }
        }
        onProgress(100)
        outFile
    }

    suspend fun downloadAuthenticatedFile(
        context: Context,
        url: String,
        cookie: String?,
        fallbackName: String
    ): Pair<File, String> = withContext(Dispatchers.IO) {
        val safeName = fallbackName.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "allegato.pdf" }
        val dir = File(context.cacheDir, "attachments").apply { mkdirs() }
        val outFile = File(dir, safeName)
        if (outFile.exists()) outFile.delete()

        val builder = Request.Builder()
            .url(url)
            .header("User-Agent", "SmartCheckAndroid/${BuildConfig.VERSION_NAME}")
        if (!cookie.isNullOrBlank()) builder.header("Cookie", cookie)

        client.newCall(builder.build()).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Allegato non disponibile (HTTP ${resp.code})")
            }
            val mime = resp.header("Content-Type")?.substringBefore(';')?.trim()
                ?.takeIf { it.isNotEmpty() && it != "application/octet-stream" }
                ?: if (safeName.endsWith(".png", true)) "image/png"
                else if (safeName.endsWith(".jpg", true) || safeName.endsWith(".jpeg", true)) "image/jpeg"
                else "application/pdf"

            val body = resp.body ?: throw IllegalStateException("File vuoto")
            body.byteStream().use { input ->
                FileOutputStream(outFile).use { output ->
                    input.copyTo(output)
                    output.flush()
                }
            }
            Pair(outFile, mime)
        }
    }

    fun openFileWithViewer(context: Context, file: File, mimeType: String) {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mimeType)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun launchInstaller(context: Context, apkFile: File) {
        openFileWithViewer(context, apkFile, "application/vnd.android.package-archive")
    }
}
