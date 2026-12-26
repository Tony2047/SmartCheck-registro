package it.smartcheck.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.widget.RemoteViews
import it.smartcheck.app.MainActivity
import it.smartcheck.app.R
import it.smartcheck.app.notifications.AlertMonitorWorker

class SmartCheckWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (widgetId in appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, widgetId)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_MANUAL_REFRESH) {
            val prefs = context.getSharedPreferences(AlertMonitorWorker.PREFS_NAME, Context.MODE_PRIVATE)
            AlertMonitorWorker.schedule(context, prefs.getBoolean(AlertMonitorWorker.KEY_ECO_MODE, false))
            updateAllWidgets(context)
        }
    }

    companion object {
        const val PREFS_WIDGET = "smartcheck_widget_cache"
        const val KEY_BADGE = "w_badge"
        const val KEY_TITLE = "w_title"
        const val KEY_SUBTITLE = "w_subtitle"
        const val KEY_DETAIL = "w_detail"
        const val KEY_EMERGENCY = "w_emergency"
        const val ACTION_MANUAL_REFRESH = "it.smartcheck.app.WIDGET_REFRESH"

        fun saveAndUpdate(
            context: Context,
            badge: String,
            title: String,
            subtitle: String,
            detail: String,
            isEmergency: Boolean = false
        ) {
            context.getSharedPreferences(PREFS_WIDGET, Context.MODE_PRIVATE).edit()
                .putString(KEY_BADGE, badge.ifBlank { "SMARTCHECK" })
                .putString(KEY_TITLE, title.ifBlank { "SmartCheck FIELD.OS" })
                .putString(KEY_SUBTITLE, subtitle)
                .putString(KEY_DETAIL, detail)
                .putBoolean(KEY_EMERGENCY, isEmergency)
                .apply()
            updateAllWidgets(context)
        }

        fun updateAllWidgets(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val comp = ComponentName(context, SmartCheckWidgetProvider::class.java)
            val ids = mgr.getAppWidgetIds(comp)
            for (id in ids) {
                updateSingleWidget(context, mgr, id)
            }
        }

        private fun updateSingleWidget(context: Context, mgr: AppWidgetManager, widgetId: Int) {
            val prefs = context.getSharedPreferences(PREFS_WIDGET, Context.MODE_PRIVATE)
            val badge = prefs.getString(KEY_BADGE, "SMARTCHECK") ?: "SMARTCHECK"
            val title = prefs.getString(KEY_TITLE, "Apri SmartCheck per sincronizzare") ?: "SmartCheck"
            val subtitle = prefs.getString(KEY_SUBTITLE, "Orario live, supplenze e presenze") ?: ""
            val detail = prefs.getString(KEY_DETAIL, "Tocca per aprire l'app") ?: ""
            val isEmergency = prefs.getBoolean(KEY_EMERGENCY, false)

            val views = RemoteViews(context.packageName, R.layout.widget_smartcheck)
            views.setTextViewText(R.id.widget_badge, badge)
            views.setTextViewText(R.id.widget_title, title)
            views.setTextViewText(R.id.widget_subtitle, subtitle)
            views.setTextViewText(R.id.widget_detail, detail)

            if (isEmergency) {
                views.setInt(R.id.widget_badge, "setBackgroundResource", R.drawable.widget_badge_red)
                views.setTextColor(R.id.widget_badge, Color.WHITE)
            } else {
                views.setInt(R.id.widget_badge, "setBackgroundResource", R.drawable.widget_badge_bg)
                views.setTextColor(R.id.widget_badge, Color.parseColor("#08090C"))
            }

            val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }

            val openIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val openPi = PendingIntent.getActivity(context, 1001, openIntent, piFlags)
            views.setOnClickPendingIntent(R.id.widget_root, openPi)

            val refIntent = Intent(context, SmartCheckWidgetProvider::class.java).apply {
                action = ACTION_MANUAL_REFRESH
            }
            val refPi = PendingIntent.getBroadcast(context, 1002, refIntent, piFlags)
            views.setOnClickPendingIntent(R.id.widget_refresh, refPi)

            mgr.updateAppWidget(widgetId, views)
        }
    }
}
