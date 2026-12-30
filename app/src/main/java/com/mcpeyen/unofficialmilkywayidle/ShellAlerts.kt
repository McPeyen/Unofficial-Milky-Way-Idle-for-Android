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
import android.text.format.DateFormat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Date

internal fun QueueAlarm.body(snapshot: QueueSnapshot) = when {
    offline && snapshot.queued > 1 -> R.string.offline_body_queue
    offline -> if (snapshot.about) R.string.offline_body_about else R.string.offline_body
    else -> if (snapshot.about) R.string.queue_body_about else R.string.queue_body
}

/** Android notifications for the game and its local reminders. */
class ShellAlerts(private val context: Context) {
    private val manager = NotificationManagerCompat.from(context)
    private val cancelled = mutableSetOf<Pair<String, Int>>() // Android still lists them for a moment

    init {
        context.getSystemService(NotificationManager::class.java).createNotificationChannels(
            listOf(
                NotificationChannel(ALERTS, context.getString(R.string.shell_channel_alerts), NotificationManager.IMPORTANCE_DEFAULT),
                NotificationChannel(QUEUE, context.getString(R.string.queue_channel), NotificationManager.IMPORTANCE_DEFAULT),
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
        if ((context.applicationContext as McMilkyWayIdle).visible || !manager.areNotificationsEnabled()) return
        val notification = NotificationCompat.Builder(context, ALERTS)
            .setSmallIcon(R.drawable.shell_ic_alert)
            .setColor(ACCENT)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(open(id))
            .setGroup(ALERTS)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .build()
        // Without this, Android makes a bundle of its own, together with the permanent notification
        val summary = NotificationCompat.Builder(context, ALERTS)
            .setSmallIcon(R.drawable.shell_ic_alert)
            .setColor(ACCENT)
            .setAutoCancel(true)
            .setContentIntent(open(0))
            .setGroup(ALERTS)
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .build()
        try {
            val number = if (tag.isEmpty()) id else 0
            cancelled -= PAGE + tag to number
            manager.notify(PAGE + tag, number, notification)
            manager.notify(SUMMARY_ID, summary)
        } catch (_: SecurityException) {
            // Permission was withdrawn between the check and the call
        }
    }

    fun queue(snapshot: QueueSnapshot, alarm: QueueAlarm) {
        if (!canRemind(context)) return
        val title = if (alarm.offline) R.string.offline_ends else R.string.queue_finished
        val time = DateFormat.getTimeFormat(context).format(Date(alarm.eventAt))
        val body = context.getString(alarm.body(snapshot), snapshot.name, time, snapshot.action)
        val notification = NotificationCompat.Builder(context, QUEUE)
            .setSmallIcon(R.drawable.shell_ic_alert)
            .setColor(ACCENT)
            .setContentTitle(context.getString(title))
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(open(0))
            .build()
        try {
            manager.notify(QUEUE, QUEUE_ID, notification)
        } catch (_: SecurityException) {
            // Permission was withdrawn between the check and the call
        }
    }

    fun cancel(id: Int, tag: String) {
        val number = if (tag.isEmpty()) id else 0
        manager.cancel(PAGE + tag, number)
        cancelled += PAGE + tag to number
        val isLast = manager.activeNotifications.none { it.tag?.startsWith(PAGE) == true && (it.tag to it.id) !in cancelled }
        if (isLast) manager.cancel(SUMMARY_ID)
    }

    private fun open(id: Int) = PendingIntent.getActivity(
        context, id, Intent(context, AlertActivity::class.java).putExtra(AlertActivity.EXTRA_NOTE, id),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    fun connection(): Notification {
        val stop = PendingIntent.getService(
            context, 0, Intent(context, ConnectionService::class.java).setAction(ConnectionService.STOP), PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(context, CONNECTION)
            .setSmallIcon(R.drawable.shell_ic_alert)
            .setColor(ACCENT)
            .setContentTitle(context.getString(R.string.shell_connected_title))
            .setContentText(context.getString(R.string.shell_connected_text))
            .setOngoing(true)
            .setGroup(CONNECTION)
            .setContentIntent(open(0))
            .addAction(0, context.getString(R.string.shell_connected_stop), stop)
            .build()
    }

    companion object {
        fun canRemind(context: Context): Boolean {
            val manager = NotificationManagerCompat.from(context)
            return manager.areNotificationsEnabled() &&
                manager.getNotificationChannel(QUEUE)?.importance != NotificationManager.IMPORTANCE_NONE
        }

        /** Sets what the page sends apart from the app's own notification */
        private const val PAGE = "page:"
        const val CONNECTION_ID = 1_000_000
        private const val SUMMARY_ID = 1_000_001
        private const val QUEUE_ID = 1_000_002
        private const val ALERTS = "alerts"
        private const val QUEUE = "queue"
        private const val CONNECTION = "connection"
        private const val ACCENT = 0xFF4357AF.toInt()
    }
}
