package com.mcpeyen.unofficialmilkywayidle

import android.Manifest
import android.app.Notification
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

/** Android notifications on behalf of the page. The game decides when; see assets/mods/notify.js. */
class ShellAlerts(private val context: Context) {
    private val manager = NotificationManagerCompat.from(context)

    init {
        context.getSystemService(NotificationManager::class.java).createNotificationChannels(
            listOf(
                NotificationChannel(ALERTS, context.getString(R.string.shell_channel_alerts), NotificationManager.IMPORTANCE_DEFAULT),
                NotificationChannel(CONNECTION, context.getString(R.string.shell_channel_connection), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
            )
        )
    }

    /** In the words of the web's Notification.permission */
    fun permission(): String = when {
        manager.areNotificationsEnabled() -> "granted"
        needsPrompt() -> "default"
        else -> "denied"
    }

    fun needsPrompt(): Boolean = Build.VERSION.SDK_INT >= 33 &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    fun show(id: Int, title: String, body: String, tag: String) {
        if (!manager.areNotificationsEnabled()) return
        val open = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(EXTRA_NOTE, id)
        val notification = NotificationCompat.Builder(context, ALERTS)
            .setSmallIcon(R.drawable.shell_ic_alert)
            .setColor(ACCENT)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .build()
        try {
            manager.notify(tag.ifEmpty { null }, if (tag.isEmpty()) id else 0, notification)
        } catch (_: SecurityException) {
            // Permission was withdrawn between the check and the call
        }
    }

    fun cancel(id: Int) = manager.cancel(id)

    fun connection(): Notification {
        val open = PendingIntent.getActivity(
            context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE
        )
        val stop = PendingIntent.getService(
            context, 0, Intent(context, ConnectionService::class.java).setAction(ConnectionService.STOP), PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(context, CONNECTION)
            .setSmallIcon(R.drawable.shell_ic_alert)
            .setColor(ACCENT)
            .setContentTitle(context.getString(R.string.shell_connected_title))
            .setContentText(context.getString(R.string.shell_connected_text))
            .setOngoing(true)
            .setContentIntent(open)
            .addAction(0, context.getString(R.string.shell_connected_stop), stop)
            .build()
    }

    companion object {
        const val EXTRA_NOTE = "note"
        const val CONNECTION_ID = 1_000_000
        private const val ALERTS = "alerts"
        private const val CONNECTION = "connection"
        private const val ACCENT = 0xFF4357AF.toInt()
    }
}
