package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Context
import android.view.ViewGroup
import android.webkit.WebView
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch

/** The screens with a web page in them. For a phone without network. */
@RunWith(AndroidJUnit4::class)
class GameScreenTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun <A : Activity, T> ActivityScenario<A>.get(read: A.() -> T): T {
        var value: T? = null
        onActivity { value = it.read() }
        @Suppress("UNCHECKED_CAST")
        return value as T
    }

    private fun until(condition: () -> Boolean) {
        val end = System.currentTimeMillis() + 8_000
        while (!condition()) {
            assertTrue("Waited too long", System.currentTimeMillis() < end)
            Thread.sleep(30)
        }
    }

    /** A script that breaks the game must not run again because Android made the screen anew */
    @Test fun aStartWithoutScriptsLastsWhenTheScreenIsMadeAnew() {
        ActivityScenario.launch(MainActivity::class.java).use { screen ->
            screen.onActivity { it.startWithoutScripts() }
            screen.recreate()
            screen.onActivity { assertTrue(it.withoutScripts) }
        }
    }

    /** Or it would go on for ever once the window is large again, although the work has ended meanwhile */
    @Test fun theFloatingWindowEndsTheEndlessSound() {
        ActivityScenario.launch(MainActivity::class.java).use { screen ->
            fun ask(id: String) = screen.onActivity { it.onPageMessage("""{"type":"stream","id":"$id"}""", GameSite.HOME) {} }
            Thread.sleep(3_000) // the page has failed by now, and nothing resets the sound any more
            ask("alchemy")
            assertEquals("alchemy", screen.get { sounds.wanted })
            screen.onActivity { it.enterPictureInPictureMode(PictureInPictureParams.Builder().build()) }
            until { screen.get { isInPictureInPictureMode } }
            until { screen.get { sounds.wanted } == "" }
            ask("enhancing")
            assertEquals("", screen.get { sounds.wanted })
        }
    }

    @Test fun aSiteIsNotLoadedOnceThePlayerHasGoneHome() {
        val address = "https://localhost/"
        val hold = CountDownLatch(1)
        val busy = CountDownLatch(64)
        repeat(64) { CoroutineScope(Dispatchers.IO).launch { busy.countDown(); hold.await() } } // so that the scripts take a while
        busy.await()
        try {
            ActivityScenario.launch<SiteActivity>(SiteActivity.intent(context, address)).use { screen ->
                fun shown() = screen.get { (findViewById<ViewGroup>(R.id.site_container).getChildAt(0) as WebView).originalUrl }
                screen.moveToState(Lifecycle.State.CREATED)
                hold.countDown()
                Thread.sleep(2_000)
                assertNull(shown())
                screen.moveToState(Lifecycle.State.RESUMED)
                until { shown() == address }
            }
        } finally {
            hold.countDown()
        }
    }
}
