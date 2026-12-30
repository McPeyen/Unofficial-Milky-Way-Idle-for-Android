package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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
    fun checksNestingBeforeParsingButSkipsQuotedTextAndExports() {
        val deep = "[".repeat(10000) + "]".repeat(10000)
        assertNull(parsePageMessage("""{"queue":$deep}"""))
        assertNull(parsePageMessage("""{/*"*/"queue":$deep}"""))
        val text = "\"$deep\\\"$deep\\"
        assertEquals(text, parsePageMessage(JSONObject().put("body", text).toString())?.getString("body"))
        val data = "a+/A".repeat(500_000)
        assertEquals(data, parsePageMessage("""{"data":"$data"}""")?.getString("data"))
        assertNotNull(parsePageMessage(List(100) { "{}" }.joinToString(",", "{\"items\":[", "]}")))
    }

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
    fun elapsedTimeAnchorsTheDepartureAndSnapshotUntilReboot() {
        val saved = QueueClock(phone, hour, 7)
        val raw = snapshot.encode(saved)
        for (shift in listOf(-3 * hour, 3 * hour)) {
            val clock = QueueClock(phone + shift + 10000, hour + 10000, 7)
            val data = requireNotNull(QueueSnapshot.decode(raw, clock))
            val away = clock.restore(phone + 5000, hour + 5000, 7)
            assertEquals(phone + shift + 5000, away)
            assertEquals(hour - 10000, requireNotNull(data.phoneEnd) - clock.wall)
            assertEquals(12 * hour - 5000, data.offlineAt(away) - clock.wall)
            assertEquals(snapshot, QueueSnapshot.decode(raw, clock.copy(boot = 8)))
            assertEquals(snapshot, QueueSnapshot.decode(snapshot.encode(), clock))
            assertEquals(phone, clock.restore(phone, hour, -1))
        }
    }

    @Test
    fun idleConfirmsOnlyThisCharactersOutstandingWork() {
        val idle = snapshot.copy(action = "", actionHrid = "", idle = true, queued = 0, endsAt = null)
        fun finish(previous: QueueSnapshot?, enabled: Boolean = true, away: Long = phone, connected: Boolean = false) =
            QueueAlarms.decide(idle, away, phone, enabled, true, 0, connected, previous)
        assertEquals(QueueAlarm(false, phone, phone), finish(snapshot))
        assertNull(finish(null))
        assertNull(finish(idle))
        assertNull(finish(snapshot.copy(characterId = 1)))
        assertNull(finish(snapshot, enabled = false))
        assertNull(finish(snapshot, away = 0))
        assertNull(finish(snapshot, connected = true))
    }

    @Test
    fun onlyAllowedRemindersWakeThePhone() {
        val end = phone + hour
        assertNull(QueueAlarms.schedule(phone, end, null, false))
        assertEquals(QueueUpdate(end, false), QueueAlarms.schedule(phone, end, end, false))
        assertEquals(QueueUpdate(end, false), QueueAlarms.schedule(phone, null, end, true))
        assertEquals(QueueUpdate(end, true), QueueAlarms.schedule(phone, end, end, true))
        assertEquals(QueueUpdate(end, false), QueueAlarms.schedule(phone, end + hour, end, true))
        assertEquals(QueueUpdate(end, false), QueueAlarms.schedule(phone, phone, end, true))
    }

    @Test
    fun offlineMessageNamesOnlyASingleAction() {
        val reminder = QueueAlarm(true, phone, phone)
        assertEquals(R.string.offline_body_queue, reminder.body(snapshot))
        assertEquals(R.string.offline_body_about, reminder.body(snapshot.copy(queued = 1)))
        assertEquals(R.string.queue_body_about, reminder.copy(offline = false).body(snapshot))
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
    fun onlyAPageThatWasRunningLatelyStartsANewOfflinePeriod() {
        var now = 0L
        val live = LiveGame { now }
        assertNull(live.character)
        live.heard(42)
        now += LiveGame.FRESH - 1
        assertEquals(42L, live.character)
        now += 1
        assertNull("the connection went a while ago", live.character)
        live.heard(42)
        live.lost()
        assertNull("another page took its place", live.character)
        live.heard(43)
        assertEquals(43L, live.character)
    }

    @Test
    fun aSmallWindowIsNotLookedAtButAnotherScreenBesideItIs() {
        val small = mutableSetOf<String>()
        val screens = OpenScreens<String> { it in small }
        assertFalse(screens.visible)
        assertTrue(screens.start("game"))
        assertTrue(screens.visible)
        small += "game"
        assertFalse(screens.visible)
        assertTrue("settings over the small game", screens.start("settings"))
        assertTrue(screens.visible)
        assertFalse("the small game is closed", screens.stop("game"))
        assertTrue(screens.visible)
        assertTrue(screens.stop("settings"))
        assertFalse(screens.visible)
        // The game's screen is destroyed small and comes back large
        small.clear()
        assertTrue(screens.start("game"))
        assertTrue(screens.visible)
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
