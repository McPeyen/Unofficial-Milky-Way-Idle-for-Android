package com.mcpeyen.unofficialmilkywayidle

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.edit

data class QueueAlarm(val offline: Boolean, val eventAt: Long, val triggerAt: Long)
internal data class QueueUpdate(val at: Long, val wake: Boolean)

/**
 * The character whose game this page has lately shown to be running. Only leaving such a page starts a new offline
 * period: one that has not connected yet, or lost its connection hours ago, says nothing about today.
 */
internal class LiveGame(private val clock: () -> Long) {
    private var id: Long? = null
    private var at = 0L
    val character get() = id?.takeIf { clock() - at < FRESH }

    fun heard(character: Long) { id = character; at = clock() }
    fun lost() { id = null }

    companion object {
        /** queue.js reports about once a minute for as long as the server talks to it */
        const val FRESH = 3 * 60_000L
    }
}

class QueueAlarms(private val context: Context) {
    private val prefs = context.getSharedPreferences("queue_alarms", Context.MODE_PRIVATE)
    private val snapshots = QueueSnapshots(context)
    private val character get() = prefs.getLong(CHARACTER, 0)
    private val manager = checkNotNull(context.getSystemService(AlarmManager::class.java))
    private val alarm = PendingIntent.getBroadcast(
        context, 0, Intent(context, QueueReceiver::class.java).setAction("com.mcpeyen.unofficialmilkywayidle.QUEUE"),
        PendingIntent.FLAG_IMMUTABLE
    )

    /** Navigation can invalidate a selection, but only a snapshot establishes one. */
    fun selected(id: Long?) {
        if (id != null && (character == 0L || id == character)) return
        prefs.edit { clear() }
        refresh()
    }

    fun stopped(characterId: Long?) {
        // A cold page that has not connected yet cannot restart an existing offline period.
        if (characterId == null && prefs.contains(AWAY)) return
        if (characterId != null && characterId != character) return
        val clock = QueueClock.now(context)
        val end = snapshots.read(character, clock)?.phoneEnd
        prefs.edit {
            // A live confirmation can still follow a finish we already announced.
            if (end == null || end > clock.wall) remove(CONSUMED)
            putLong(AWAY, clock.wall)
            putLong(ELAPSED, clock.elapsed)
            putInt(BOOT, clock.boot)
        }
        refresh()
    }

    /** The page's final visibilitychange can arrive on either side of onStop. */
    fun updated(snapshot: QueueSnapshot, synced: Boolean = false): Boolean {
        val clock = QueueClock.now(context)
        val saved = snapshots.read(snapshot.characterId, clock)
        if (!synced && saved != null && saved.now > snapshot.now) return false
        snapshots.save(snapshot, clock)
        val previous = saved?.takeIf { character == snapshot.characterId }
        if (previous == null || previous.idle && !snapshot.idle) prefs.edit {
            putLong(CHARACTER, snapshot.characterId)
            remove(CONSUMED)
        }
        refresh(clock, snapshot, previous)
        return true
    }

    fun refresh() {
        val clock = QueueClock.now(context)
        refresh(clock, snapshots.read(character, clock), null)
    }

    private fun refresh(clock: QueueClock, snapshot: QueueSnapshot?, previous: QueueSnapshot?) {
        val now = clock.wall
        val away = clock.restore(prefs.getLong(AWAY, 0), prefs.getLong(ELAPSED, -1), prefs.getInt(BOOT, -1))
        val settings = AppSettings(context)
        val visible = (context.applicationContext as McMilkyWayIdle).visible
        val next = if (visible || prefs.getBoolean(CONSUMED, false)) null else snapshot?.let {
            decide(it, away, now, settings.queueAlert, settings.offlineAlert, settings.offlineLead,
                settings.backgroundMode, previous)
        }
        val allowed = next != null && ShellAlerts.canRemind(context)
        if (snapshot != null && next != null && next.triggerAt <= now && allowed) {
            prefs.edit { putBoolean(CONSUMED, true) }
            ShellAlerts(context).queue(if (snapshot.idle && previous != null) previous else snapshot, next)
        }
        // An early offline reminder leaves the widget's real stop intact.
        val widget = QueueWidget.update(context, now) { queueWidgetState(snapshot, away, now) }
        val update = schedule(now, next?.triggerAt, widget, allowed) ?: return manager.cancel(alarm)
        val trigger = clock.elapsed + (update.at - now)
        if (update.wake) manager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, alarm)
        else manager.set(AlarmManager.ELAPSED_REALTIME, trigger, alarm)
    }

    companion object {
        private const val AWAY = "away"
        private const val ELAPSED = "elapsed"
        private const val BOOT = "boot"
        private const val CHARACTER = "character"
        private const val CONSUMED = "consumed"

        internal fun schedule(now: Long, reminder: Long?, widget: Long?, allowed: Boolean): QueueUpdate? {
            val alert = reminder.takeIf { allowed }
            val at = nextQueueUpdate(now, alert, widget) ?: return null
            return QueueUpdate(at, at == alert)
        }

        fun decide(
            snapshot: QueueSnapshot, away: Long, now: Long,
            queue: Boolean, offline: Boolean, leadMinutes: Int, connected: Boolean,
            previous: QueueSnapshot? = null,
        ): QueueAlarm? {
            if (away == 0L || connected) return null
            if (snapshot.idle) {
                if (!queue || previous == null || previous.idle || previous.characterId != snapshot.characterId) return null
                return QueueAlarm(false, now, now)
            }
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
