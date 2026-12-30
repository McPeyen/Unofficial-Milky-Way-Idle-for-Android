package com.mcpeyen.unofficialmilkywayidle

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Do the reminders really arrive? Waits for Android's own alarm, so each test takes some seconds. */
@RunWith(AndroidJUnit4::class)
class QueueAlarmTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val notifications = context.getSystemService(NotificationManager::class.java)
    private val alarms = QueueAlarms(context)
    private val settings = AppSettings(context)
    private val oldLead = settings.offlineLead
    private val oldQueue = settings.queueAlert
    private val oldOffline = settings.offlineAlert
    private val oldBackground = settings.backgroundMode
    private var until = 0L

    @Before fun clean() {
        until = SystemClock.elapsedRealtime() + 10_500
        alarms.selected(null)
        settings.backgroundMode = false
        settings.queueAlert = true
        settings.offlineAlert = true
        settings.offlineLead = 0
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        notifications.cancelAll()
        assertNotNull(waitFor { shown() == null })
    }

    @After fun after() {
        alarms.selected(null)
        settings.offlineLead = oldLead
        settings.queueAlert = oldQueue
        settings.offlineAlert = oldOffline
        settings.backgroundMode = oldBackground
        notifications.cancelAll()
    }

    @Test fun finishedQueueIsAnnouncedWithTheAppClosed() {
        leave(id = 1, endsIn = 5_500)
        assertNull("too early", shown())
        assertNotNull("no reminder", waitFor { shown() })
        assertEquals(context.getString(R.string.queue_finished), shown())
    }

    @Test fun offlineLimitIsAnnouncedWhenItComesFirst() {
        leave(id = 2, endsIn = 60_000, limitIn = 5_500)
        assertNotNull("no reminder", waitFor { shown() })
        assertEquals(context.getString(R.string.offline_ends), shown())
    }

    @Test fun settingsSuppressBothAnOverdueEstimateAndTheLiveFinish() {
        ActivityScenario.launch(ScriptManagerActivity::class.java).use {
            val work = leave(id = 3, endsIn = 200)
            SystemClock.sleep(300)
            alarms.refresh()
            alarms.updated(idle(work))
            ShellAlerts(context).show(1, "Idle", "Finished", "idle")
            SystemClock.sleep(300)
            assertNull(shown())
        }
        SystemClock.sleep(300)
        assertNull(shown())
    }

    @Test fun aColdPageWithNoDataKeepsThePreviousDeparture() {
        leave(id = 5, endsIn = 300)
        SystemClock.sleep(400)
        val cold = QueueAlarms(context)
        cold.selected(5)
        cold.stopped(null)
        cold.refresh()
        assertEquals(context.getString(R.string.queue_finished), waitFor { shown() })
    }

    @Test fun leavingAPageThatNeverConnectedDoesNotMoveTheOfflineLimit() {
        val before = SystemClock.elapsedRealtime()
        leave(id = 13, endsIn = 60_000, limitIn = 5_500)
        SystemClock.sleep(3_000)
        alarms.stopped(null)
        assertNotNull("no reminder", waitFor { shown() })
        assertEquals(context.getString(R.string.offline_ends), shown())
        assertTrue("it started again", SystemClock.elapsedRealtime() - before < 8_000)
    }

    @Test fun remindersWaitWhileAScreenOfTheAppIsOpen() {
        val app = context.applicationContext as McMilkyWayIdle
        assertFalse(app.visible)
        ActivityScenario.launch(ScriptManagerActivity::class.java).use {
            assertTrue(app.visible)
            it.recreate()
            assertTrue(app.visible)
        }
        assertNotNull(waitFor { !app.visible })
    }

    @Test fun logoutAndSwitchingClearThePreviousSelection() {
        for (id in listOf(null, 7L)) {
            leave(id = 6, endsIn = 300)
            alarms.selected(id)
            alarms.stopped(null)
            SystemClock.sleep(400)
            alarms.refresh()
            SystemClock.sleep(200)
            assertNull(shown())
        }
    }

    @Test fun liveFinishBeatsTheEstimateAndOnlyArrivesOnce() {
        val work = leave(id = 8, endsIn = 60_000)
        alarms.updated(idle(work))
        assertEquals(context.getString(R.string.queue_finished), waitFor { shown() })
        notifications.cancelAll()
        assertNotNull(waitFor { shown() == null })
        alarms.updated(idle(work))
        alarms.refresh()
        SystemClock.sleep(300)
        assertNull(shown())
    }

    @Test fun liveFinishAfterTheEstimateDoesNotRepeatItEvenAfterLeavingAgain() {
        val work = leave(id = 9, endsIn = 300)
        SystemClock.sleep(400)
        alarms.refresh()
        assertEquals(context.getString(R.string.queue_finished), waitFor { shown() })
        notifications.cancelAll()
        assertNotNull(waitFor { shown() == null })
        alarms.stopped(work.characterId)
        alarms.updated(idle(work))
        SystemClock.sleep(300)
        assertNull(shown())
    }

    @Test fun firstSnapshotAfterStopStillHasADeparture() {
        alarms.stopped(null)
        alarms.selected(12)
        val now = System.currentTimeMillis()
        val work = QueueSnapshot(12, "Benchy", "Cow", "/actions/milking/cow", now, now, now + 60_000,
            now + 3_600_000, about = false, idle = false, queued = 1)
        assertTrue(alarms.updated(work, synced = true))
        alarms.updated(idle(work))
        assertEquals(context.getString(R.string.queue_finished), waitFor { shown() })
    }

    @Test fun pageIdleAlertsYieldOnlyToAnEnabledLocalReminder() {
        assertTrue(settings.toPageConfig().getBoolean("localFinish"))
        settings.queueAlert = false
        assertFalse(settings.toPageConfig().getBoolean("localFinish"))
        settings.queueAlert = true
        settings.backgroundMode = true
        assertFalse(settings.toPageConfig().getBoolean("localFinish"))
    }

    @Test fun changingTheLeadWithoutMainUpdatesTheMultiActionReminder() {
        leave(id = 10, endsIn = 7_200_000, limitIn = 1_800_000, queued = 2)
        assertNull(shown())
        settings.offlineLead = 60
        assertEquals(context.getString(R.string.offline_ends), waitFor { shown() })
        val body = notifications.activeNotifications.first().notification.extras.getCharSequence("android.text").toString()
        assertTrue(body.contains("Benchy"))
        assertFalse(body.contains("Holy Cow"))
    }

    @Test fun freshSyncCanReplaceAFutureGameClockButOrdinaryUpdatesCannot() {
        val work = leave(id = 11, endsIn = 60_000)
        val future = work.copy(now = work.now + 60_000)
        assertTrue(alarms.updated(future))
        assertFalse(alarms.updated(work))
        assertTrue(alarms.updated(work, synced = true))
        assertEquals(work.now, QueueSnapshots(context).read(11)?.now)
    }

    @Test fun aReminderMissedWhileThePhoneWasOffComesOnceAfterTheRestart() {
        leave(id = 4, endsIn = 1_500)
        SystemClock.sleep(1_600)
        repeat(2) { QueueReceiver().onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED)) }
        assertNotNull("no reminder", waitFor { shown() })
        notifications.cancelAll()
        waitFor { shown() == null }
        QueueReceiver().onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
        SystemClock.sleep(500)
        assertNull("told twice", shown())
    }

    private fun idle(work: QueueSnapshot) =
        work.copy(action = "", actionHrid = "", endsAt = null, idle = true, queued = 0)

    private fun leave(id: Long, endsIn: Long, limitIn: Long = 3_600_000, queued: Int = 1): QueueSnapshot {
        val now = System.currentTimeMillis()
        val work = QueueSnapshot(id, "Benchy", "Holy Cow", "/actions/milking/holy_cow", now, now, now + endsIn,
            now + limitIn, about = false, idle = false, queued = queued)
        assertTrue(alarms.updated(work, synced = true))
        alarms.stopped(id)
        return work
    }

    private fun shown(): String? =
        notifications.activeNotifications.firstOrNull()?.notification?.extras?.getString("android.title")

    private fun <T> waitFor(what: () -> T?): T? {
        while (SystemClock.elapsedRealtime() < until) {
            what()?.let { if (it != false) return it }
            SystemClock.sleep(200)
        }
        return null
    }
}
