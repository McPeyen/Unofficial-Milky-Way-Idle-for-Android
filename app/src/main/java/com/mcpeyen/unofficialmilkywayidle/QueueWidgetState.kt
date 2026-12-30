package com.mcpeyen.unofficialmilkywayidle

private const val DAY = 86_400_000L

// If Android froze the page before visibilitychange, offline hours start at onStop.
internal fun QueueSnapshot.offlineAt(away: Long) = phoneLimit + (away - receivedAt).coerceAtLeast(0)

internal data class QueueWidgetState(
    val character: String? = null,
    val action: String? = null,
    val waiting: Int = 0,
    val about: Boolean = false,
    val since: Long? = null,
    val daysOld: Long? = null,
    val nextUpdate: Long? = null,
) {
    val countdown: Long? get() = nextUpdate.takeIf { daysOld == null }
    val displayTime: Long? get() = since ?: countdown

    fun title(): Int? = when {
        character == null -> R.string.widget_open
        since != null -> R.string.widget_idle
        daysOld != null -> R.string.widget_last_update
        else -> null
    }

    fun detail(compact: Boolean): Int? = when {
        character == null -> null
        since != null -> if (about) R.string.widget_since_about else R.string.widget_since
        daysOld != null -> R.string.widget_days
        compact -> if (about) R.string.widget_approx else R.string.widget_until
        else -> if (about) R.string.widget_end_about else R.string.widget_end
    }

    fun badge(wide: Boolean): Int? = when {
        since != null && daysOld != null -> R.string.widget_age
        countdown == null -> null
        wide -> R.string.widget_waiting
        else -> R.string.widget_more
    }
}

internal fun queueWidgetState(snapshot: QueueSnapshot?, away: Long, now: Long): QueueWidgetState {
    if (snapshot == null) return QueueWidgetState()
    val age = now - snapshot.receivedAt
    val days = if (age > 3 * DAY) age / DAY else null
    val stop = minOf(snapshot.phoneEnd ?: Long.MAX_VALUE, snapshot.offlineAt(away))
    return when {
        snapshot.idle -> QueueWidgetState(snapshot.name, since = snapshot.receivedAt, daysOld = days)
        stop <= now -> QueueWidgetState(snapshot.name, about = snapshot.about, since = stop, daysOld = days)
        days != null -> QueueWidgetState(snapshot.name, daysOld = days, nextUpdate = stop)
        else -> QueueWidgetState(snapshot.name, snapshot.action, snapshot.queued - 1, snapshot.about, nextUpdate = stop)
    }
}

internal fun nextQueueUpdate(now: Long, reminder: Long?, widget: Long?): Long? =
    listOfNotNull(reminder, widget).filter { it > now }.minOrNull()
