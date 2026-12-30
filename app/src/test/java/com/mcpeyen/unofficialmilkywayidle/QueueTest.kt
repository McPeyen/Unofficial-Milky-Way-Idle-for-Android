package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QueueTest {
    private val hour = 3_600_000L
    private val game = 1_800_000_000_000L
    private val phone = game - 2 * hour

    private fun message() = JSONObject()
        .put("characterId", 42).put("name", "Jane")
        .put("action", "奶牛").put("actionHrid", "/actions/milking/cow")
        .put("now", game).put("endsAt", game + hour).put("limitAt", game + 12 * hour)
        .put("about", true).put("idle", false).put("queued", 2)

    private val snapshot = requireNotNull(QueueSnapshot.parse(message(), phone))

    private fun alarm(
        data: QueueSnapshot = snapshot, away: Long = phone, now: Long = away,
        queue: Boolean = true, offline: Boolean = true, lead: Int = 0, connected: Boolean = false,
    ) = QueueAlarms.decide(data, away, now, queue, offline, lead, connected)

    @Test
    fun rejectsMalformedMessagesAndCoercions() {
        assertNull(QueueSnapshot.decode("{"))
        assertNull(QueueSnapshot.parse(JSONObject(), phone))
        for ((key, value) in listOf(
            "characterId" to -1, "characterId" to "42", "characterId" to 42.5,
            "name" to " ", "name" to "a".repeat(65), "name" to "Jane\nDoe",
            "action" to 5, "action" to "x".repeat(121), "actionHrid" to "https://example.org",
            "idle" to "false", "idle" to true, "about" to 1, "queued" to 0, "queued" to 1001,
            "now" to game.toString(), "now" to Long.MAX_VALUE, "endsAt" to "null",
            "endsAt" to game + 721 * hour, "limitAt" to game - 1, "limitAt" to Long.MIN_VALUE,
            "limitAt" to game + 721 * hour,
        )) assertNull(key, QueueSnapshot.parse(message().put(key, value), phone))
        assertNull(QueueSnapshot.parse(message().apply { remove("endsAt") }, phone))
    }

    @Test
    fun storesBothClocksAndCorrectsInEitherDirection() {
        assertEquals(snapshot, QueueSnapshot.decode(snapshot.encode()))
        assertEquals(phone + hour, snapshot.phoneEnd)
        assertEquals(phone + 12 * hour, snapshot.phoneLimit)
        val fast = requireNotNull(QueueSnapshot.parse(message(), game + hour))
        assertEquals(game + 2 * hour, fast.phoneEnd)
        assertEquals(game + 13 * hour, fast.phoneLimit)
    }

    @Test
    fun alertsOnlyForTheFirstStop() {
        val end = phone + hour
        assertEquals(QueueAlarm(false, end, end), alarm(lead = 60))
        val limit = phone + 12 * hour
        assertEquals(QueueAlarm(false, limit, limit), alarm(snapshot.copy(endsAt = snapshot.limitAt)))
        assertEquals(QueueAlarm(true, limit, limit), alarm(snapshot.copy(endsAt = snapshot.limitAt + 1)))
    }

    @Test
    fun unlimitedQueueUsesTheSelectedLead() {
        val unlimited = requireNotNull(QueueSnapshot.parse(message().put("endsAt", JSONObject.NULL), phone))
        assertEquals(unlimited, QueueSnapshot.decode(unlimited.encode()))
        val limit = phone + 12 * hour
        assertEquals(QueueAlarm(true, limit, limit), alarm(unlimited))
        assertEquals(QueueAlarm(true, limit, limit - hour / 4), alarm(unlimited, lead = 15))
        assertEquals(QueueAlarm(true, limit, limit - hour), alarm(unlimited, lead = 60))
        assertEquals(QueueAlarm(true, limit, limit), alarm(unlimited, lead = 123))
    }

    @Test
    fun rebootAfterTriggerDeliversNowWithOriginalEventTime() {
        val now = phone + 14 * hour
        assertEquals(QueueAlarm(false, phone + hour, now), alarm(now = now))
        val limit = phone + 12 * hour
        val unlimited = snapshot.copy(endsAt = null)
        assertEquals(QueueAlarm(true, limit, now), alarm(unlimited, now = now, lead = 15))
        assertEquals(QueueAlarm(true, limit, limit - 1), alarm(unlimited, now = limit - 1, lead = 15))
    }

    @Test
    fun leavingAgainDoesNotReplayAnOldFinish() {
        assertNull(alarm(away = phone + 2 * hour))
    }

    @Test
    fun frozenPageCountsOfflineHoursFromStop() {
        val limit = phone + 14 * hour
        assertEquals(QueueAlarm(true, limit, limit), alarm(snapshot.copy(endsAt = null), away = phone + 2 * hour))
    }

    @Test
    fun disabledAlertsNeverFallThroughToTheOtherReminder() {
        assertNull(alarm(queue = false))
        assertNull(alarm(snapshot.copy(endsAt = null), offline = false))
        assertNull(alarm(snapshot.copy(endsAt = snapshot.limitAt + hour), offline = false))
        assertNull(alarm(connected = true))
        assertNull(alarm(snapshot.copy(endsAt = null), connected = true))
    }

    @Test
    fun noWorkMeansNoReminder() {
        val idle = message().put("action", "").put("actionHrid", "").put("idle", true)
            .put("queued", 0).put("endsAt", JSONObject.NULL)
        assertNull(alarm(requireNotNull(QueueSnapshot.parse(idle, phone))))
    }
}
