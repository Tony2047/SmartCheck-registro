package it.smartcheck.app.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import it.smartcheck.app.MainActivity
import it.smartcheck.app.R

object AlertNotifier {

    const val CHANNEL_EMERGENCY = "smartcheck_emergency_v5"
    const val CHANNEL_TAMPER = "smartcheck_tamper_v5"
    const val CHANNEL_EXIT = "smartcheck_exit_v5"
    const val CHANNEL_CHAT = "smartcheck_chat_v5"

    private const val ID_EMERGENCY = 5001
    private const val ID_TAMPER = 5002
    private const val ID_EXIT = 5003
    private const val ID_CHAT = 5004

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val alarmAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val chEmergency = NotificationChannel(
            CHANNEL_EMERGENCY,
            "Emergenza & Prove di Evacuazione",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Allarmi evacuazione EN54, sisma e prove ufficiali d'istituto"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 250, 600, 250, 800)
            setBypassDnd(true)
            setSound(alarmSound, alarmAttrs)
        }

        val chTamper = NotificationChannel(
            CHANNEL_TAMPER,
            "Allarme Antifurto Tamper ESP32",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Manomissione nodi ESP32 (riservato a Docenti, Dirigente e Admin)"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 250, 120, 250, 120, 250)
            setBypassDnd(true)
            setSound(alarmSound, alarmAttrs)
        }

        val chExit = NotificationChannel(
            CHANNEL_EXIT,
            "Richieste Uscita Anticipata",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Notifiche richieste di uscita anticipata in attesa di approvazione"
            enableVibration(true)
        }

        val chChat = NotificationChannel(
            CHANNEL_CHAT,
            "Chat Interna Staff",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Nuovi messaggi nella chat interna tra Docenti, Dirigente e Admin"
        }

        nm.createNotificationChannel(chEmergency)
        nm.createNotificationChannel(chTamper)
        nm.createNotificationChannel(chExit)
        nm.createNotificationChannel(chChat)
    }

    private fun canPost(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun openAppIntent(context: Context, reqCode: Int, targetScreen: String? = null): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (!targetScreen.isNullOrBlank()) {
                putExtra("open_screen", targetScreen)
            }
        }
        return PendingIntent.getActivity(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun notifyEmergency(context: Context, isDrill: Boolean, source: String) {
        if (!canPost(context)) return
        ensureChannels(context)
        val title = if (isDrill) "PROVA DI EVACUAZIONE ISTITUTO" else "EMERGENZA EVACUAZIONE IN CORSO"
        val text = if (isDrill) {
            "Esercitazione ufficiale in corso su tutta la scuola ($source). Tocca per aprire SmartCheck."
        } else {
            "Allarme evacuazione attivo ($source). Tocca subito per aprire il contrappello!"
        }
        val pi = openAppIntent(context, ID_EMERGENCY)
        val notif = NotificationCompat.Builder(context, CHANNEL_EMERGENCY)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setOngoing(!isDrill)
            .setContentIntent(pi)
            .setFullScreenIntent(pi, true)
            .build()
        NotificationManagerCompat.from(context).notify(ID_EMERGENCY, notif)
    }

    fun notifyTamper(context: Context, deviceCode: String, location: String, reason: String) {
        if (!canPost(context)) return
        ensureChannels(context)
        val text = "Nodo $deviceCode ($location) — $reason. Tocca per verificare."
        val notif = NotificationCompat.Builder(context, CHANNEL_TAMPER)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("ALLARME TAMPER ESP32")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context, ID_TAMPER))
            .build()
        NotificationManagerCompat.from(context).notify(ID_TAMPER, notif)
    }

    fun notifyEarlyExit(context: Context, count: Int, firstStudent: String) {
        if (!canPost(context)) return
        ensureChannels(context)
        val text = if (count == 1) {
            "$firstStudent ha richiesto un'uscita anticipata."
        } else {
            "$count richieste di uscita anticipata in attesa (es. $firstStudent)."
        }
        val notif = NotificationCompat.Builder(context, CHANNEL_EXIT)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Uscita Anticipata in Attesa")
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context, ID_EXIT, "wc"))
            .build()
        NotificationManagerCompat.from(context).notify(ID_EXIT, notif)
    }

    fun notifyChatUnread(context: Context, unreadCount: Int) {
        if (!canPost(context)) return
        ensureChannels(context)
        val text = if (unreadCount == 1) {
            "Hai 1 nuovo messaggio nella Chat Interna Staff."
        } else {
            "Hai $unreadCount nuovi messaggi non letti nella Chat Staff."
        }
        val notif = NotificationCompat.Builder(context, CHANNEL_CHAT)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("SmartCheck Chat Staff")
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context, ID_CHAT, "chat"))
            .build()
        NotificationManagerCompat.from(context).notify(ID_CHAT, notif)
    }
}
