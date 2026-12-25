package it.smartcheck.app.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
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

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val emChan = NotificationChannel(
            CHANNEL_EMERGENCY,
            "Emergenza & Prove di Evacuazione",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Allarmi critici di evacuazione reale e prove di istituto"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 500, 200, 500, 200, 800)
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }

        val tamperChan = NotificationChannel(
            CHANNEL_TAMPER,
            "Allarmi Antifurto ESP32",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Manomissione o rimozione nodi hardware ESP32"
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 350, 150, 350)
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }

        val exitChan = NotificationChannel(
            CHANNEL_EXIT,
            "Richieste Uscita Anticipata",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Richieste di uscita anticipata inviate dagli studenti"
        }

        mgr.createNotificationChannels(listOf(emChan, tamperChan, exitChan))
    }

    fun showNotification(
        context: Context,
        channelId: String,
        notificationId: Int,
        title: String,
        body: String,
        highPriority: Boolean = true
    ) {
        ensureChannels(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            context,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(if (highPriority) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(if (highPriority) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_MESSAGE)

        NotificationManagerCompat.from(context).notify(notificationId, builder.build())
    }
}
