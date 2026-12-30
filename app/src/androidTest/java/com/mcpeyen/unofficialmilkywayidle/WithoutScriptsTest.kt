package com.mcpeyen.unofficialmilkywayidle

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** For a phone without network, like everything here that opens the game's screen */
@RunWith(AndroidJUnit4::class)
class WithoutScriptsTest {
    /** A script that breaks the game must not run again because Android made the screen anew */
    @Test fun aStartWithoutScriptsLastsWhenTheScreenIsMadeAnew() {
        ActivityScenario.launch(MainActivity::class.java).use { screen ->
            screen.onActivity { it.startWithoutScripts() }
            screen.recreate()
            screen.onActivity { assertTrue(it.withoutScripts) }
        }
    }
}
