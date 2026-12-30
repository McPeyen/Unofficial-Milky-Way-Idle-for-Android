package com.mcpeyen.unofficialmilkywayidle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QueueWidgetTest {
    private val hour = 3_600_000L
    private val game = 1_800_000_000_000L
    private val phone = game + 2 * hour
    private val snapshot = QueueSnapshot(
        42, "Jane", "Cow", "/actions/milking/cow", game, phone,
        game + hour, game + 12 * hour, true, false, 3
    )

    @Test
    fun firstRunHasNoTimer() {
        val state = queueWidgetState(null, 0, phone)
        assertEquals(R.string.widget_open, state.title())
        assertNull(state.nextUpdate)
    }

    @Test
    fun showsOnlyActionsBehindTheCurrentOne() {
        val state = queueWidgetState(snapshot, 0, phone)
        assertEquals("Jane", state.character)
        assertEquals("Cow", state.action)
        assertEquals(2, state.waiting)
        assertEquals(R.string.widget_more, state.badge(false))
        assertEquals(R.string.widget_waiting, state.badge(true))
        assertEquals(phone + hour, state.countdown)
        assertEquals(R.string.widget_end_about, state.detail(false))
        assertEquals(R.string.widget_approx, state.detail(true))
        val one = queueWidgetState(snapshot.copy(queued = 1, about = false), 0, phone)
        assertEquals(0, one.waiting)
        assertEquals(R.string.widget_end, one.detail(false))
        assertEquals(R.string.widget_until, one.detail(true))
    }

    @Test
    fun switchesAtTheDeadlineAndKeepsTheOriginalTimeAfterReboot() {
        val end = phone + hour
        assertEquals(end, queueWidgetState(snapshot, phone, end - 1).nextUpdate)
        for (now in listOf(end, end + hour)) {
            val state = queueWidgetState(snapshot, phone, now)
            assertEquals(R.string.widget_idle, state.title())
            assertEquals(end, state.since)
            assertEquals(R.string.widget_since_about, state.detail(false))
            assertNull(state.countdown)
            assertNull(state.nextUpdate)
        }
    }

    @Test
    fun alreadyIdleUsesTheReportTime() {
        val idle = snapshot.copy(idle = true, queued = 0, action = "", actionHrid = "", endsAt = null, about = false)
        val state = queueWidgetState(idle, phone, phone + hour)
        assertEquals(phone, state.since)
        assertEquals(R.string.widget_since, state.detail(true))
        assertNull(state.nextUpdate)
    }

    @Test
    fun unlimitedAndLongQueuesStopWithTheOfflineAlarmEvenWhenThePageFroze() {
        val away = phone + 2 * hour
        val limit = away + 12 * hour
        for (end in listOf(null, game + 15 * hour)) {
            val data = snapshot.copy(endsAt = end)
            val alarm = QueueAlarms.decide(data, away, away, true, true, 60, false)
            val state = queueWidgetState(data, away, limit - 1)
            assertEquals(limit, state.countdown)
            assertEquals(alarm?.eventAt, state.nextUpdate)
            assertEquals(limit, queueWidgetState(data, away, limit).since)
        }
    }

    @Test
    fun finalSnapshotAfterStopUsesItsOwnLimit() {
        val data = snapshot.copy(endsAt = null)
        assertEquals(phone + 12 * hour, queueWidgetState(data, phone - hour, phone).nextUpdate)
    }

    @Test
    fun anEarlyOrDisabledNotificationDoesNotCancelTheWidget() {
        val limit = phone + 12 * hour
        val lead = limit - hour
        assertEquals(lead, nextQueueUpdate(phone, lead, limit))
        assertEquals(limit, nextQueueUpdate(lead, lead, limit))
        assertEquals(limit, nextQueueUpdate(phone, null, limit))
        assertEquals(lead, nextQueueUpdate(phone, lead, null))
        assertNull(nextQueueUpdate(limit, lead, limit))
        assertNull(nextQueueUpdate(phone, null, null))
    }

    @Test
    fun staleIdleStillShowsTheStopAndAgeInWholeDays() {
        val boundary = phone + 72 * hour
        assertNull(queueWidgetState(snapshot, phone, boundary).daysOld)
        assertEquals(3L, queueWidgetState(snapshot, phone, boundary + 1).daysOld)
        val state = queueWidgetState(snapshot, phone, phone + 110 * hour)
        assertEquals(4L, state.daysOld)
        assertEquals(R.string.widget_age, state.badge(false))
        assertEquals(R.string.widget_since_about, state.detail(false))
        assertEquals(phone + hour, state.displayTime)
    }

    @Test
    fun staleWorkShowsAgeInsteadOfALiveEstimate() {
        val data = snapshot.copy(endsAt = null, limitAt = game + 100 * hour)
        val state = queueWidgetState(data, phone, phone + 73 * hour)
        assertEquals(R.string.widget_last_update, state.title())
        assertEquals(R.string.widget_days, state.detail(false))
        assertEquals(3L, state.daysOld)
        assertNull(state.displayTime)
        assertNull(state.badge(true))
        assertNull(state.countdown)
        assertEquals(phone + 100 * hour, state.nextUpdate)
    }
}
