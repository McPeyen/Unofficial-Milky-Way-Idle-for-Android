package com.mcpeyen.unofficialmilkywayidle

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Do the reminders really arrive? Waits for Android's own alarm, so each test takes some seconds. */
@RunWith(AndroidJUnit4::class)
class QueueAlarmTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val notifications = context.getSystemService(NotificationManager::class.java)
    private val alarms = QueueAlarms(context)

    @Before fun clean() {
        AppSettings(context).backgroundMode = false
        alarms.cancel()
        notifications.cancelAll()
        waitFor { shown() == null }
    }

    @After fun after() {
        alarms.cancel()
        notifications.cancelAll()
    }

    @Test fun finishedQueueIsAnnouncedWithTheAppClosed() {
        leave(id = 1, endsIn = 7_000)
        assertNull("too early", shown())
        assertNotNull("no reminder", waitFor { shown() })
        assertEquals(context.getString(R.string.queue_finished), shown())
    }

    @Test fun offlineLimitIsAnnouncedWhenItComesFirst() {
        leave(id = 2, endsIn = 60_000, limitIn = 7_000)
        assertNotNull("no reminder", waitFor { shown() })
        assertEquals(context.getString(R.string.offline_ends), shown())
    }

    @Test fun comingBackInTimeCancelsIt() {
        leave(id = 3, endsIn = 6_000)
        alarms.cancel()
        SystemClock.sleep(12_000)
        assertNull(shown())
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

    private fun leave(id: Long, endsIn: Long, limitIn: Long = 3_600_000) {
        val now = System.currentTimeMillis()
        QueueSnapshots(context).save(
            QueueSnapshot(id, "Benchy", "Holy Cow", "/actions/milking/holy_cow", now, now, now + endsIn, now + limitIn, about = false, idle = false, queued = 1)
        )
        alarms.stopped(id)
    }

    private fun shown(): String? =
        notifications.activeNotifications.firstOrNull()?.notification?.extras?.getString("android.title")

    private fun <T> waitFor(what: () -> T?): T? {
        val until = SystemClock.elapsedRealtime() + 20_000
        while (SystemClock.elapsedRealtime() < until) {
            what()?.let { if (it != false) return it }
            SystemClock.sleep(200)
        }
        return null
    }
}
