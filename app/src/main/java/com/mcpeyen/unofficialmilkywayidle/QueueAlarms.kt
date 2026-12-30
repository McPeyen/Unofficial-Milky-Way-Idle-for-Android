package com.mcpeyen.unofficialmilkywayidle

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.edit

data class QueueAlarm(val offline: Boolean, val eventAt: Long, val triggerAt: Long)

class QueueAlarms(private val context: Context) {
    private val prefs = context.getSharedPreferences("queue_alarms", Context.MODE_PRIVATE)
    private val manager = checkNotNull(context.getSystemService(AlarmManager::class.java))
    private val alarm = PendingIntent.getBroadcast(
        context, 0, Intent(context, QueueReceiver::class.java).setAction("com.mcpeyen.unofficialmilkywayidle.QUEUE"),
        PendingIntent.FLAG_IMMUTABLE
    )

    fun cancel() {
        prefs.edit { putBoolean(CONSUMED, true) }
        refresh()
    }

    fun stopped(characterId: Long?) {
        prefs.edit {
            remove(CONSUMED)
            putLong(AWAY, System.currentTimeMillis())
            putLong(CHARACTER, characterId ?: 0)
        }
        refresh()
    }

    /** The page's final visibilitychange can arrive on either side of onStop. */
    fun updated(characterId: Long) {
        if (prefs.getLong(CHARACTER, 0) != characterId) prefs.edit { putLong(CHARACTER, characterId) }
        refresh()
    }

    fun refresh() {
        val away = prefs.getLong(AWAY, 0)
        val settings = AppSettings(context)
        val now = System.currentTimeMillis()
        val snapshots = QueueSnapshots(context)
        val snapshot = snapshots.read(prefs.getLong(CHARACTER, 0))
        val next = if (away == 0L || prefs.getBoolean(CONSUMED, false)) null else snapshot?.let {
            decide(it, away, now, settings.queueAlert, settings.offlineAlert, settings.offlineLead, settings.backgroundMode)
        }
        // An early offline reminder consumes only the notification. Keep the real stop for the widget.
        val widget = QueueWidget.update(context, now) {
            if (snapshot != null) queueWidgetState(snapshot, away, now)
            else queueWidgetState(snapshots.latest(), 0, now)
        }
        val trigger = nextQueueUpdate(now, next?.triggerAt, widget)
        if (trigger == null) {
            manager.cancel(alarm)
        } else {
            // A few minutes either way are fine. No exact alarm permission needed.
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, alarm)
        }
        if (snapshot != null && next != null && next.triggerAt <= now) {
            prefs.edit { putBoolean(CONSUMED, true) }
            ShellAlerts(context).queue(snapshot, next)
        }
    }

    companion object {
        private const val AWAY = "away"
        private const val CHARACTER = "character"
        private const val CONSUMED = "consumed"

        fun decide(
            snapshot: QueueSnapshot, away: Long, now: Long,
            queue: Boolean, offline: Boolean, leadMinutes: Int, connected: Boolean,
        ): QueueAlarm? {
            if (snapshot.idle || connected) return null
            val limit = snapshot.offlineAt(away)
            val end = snapshot.phoneEnd
            if (end != null && end <= limit) {
                // Returning and leaving again before reconnecting must not replay an old finish.
                return if (queue && end >= away) QueueAlarm(false, end, maxOf(now, end)) else null
            }
            if (!offline) return null
            val lead = if (leadMinutes == 15 || leadMinutes == 60) leadMinutes * 60_000L else 0L
            return QueueAlarm(true, limit, maxOf(now, limit - lead))
        }
    }
}

class QueueReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        QueueAlarms(context).refresh()
    }
}
