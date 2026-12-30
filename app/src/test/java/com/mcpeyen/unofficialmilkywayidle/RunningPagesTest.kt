package com.mcpeyen.unofficialmilkywayidle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RunningPagesTest {
    private val said = mutableListOf<String>()
    private val pages = RunningPages<String, String> { pages, on -> said += (if (on) "run " else "rest ") + pages.joinToString() }

    private fun expect(vararg words: String) {
        assertEquals(words.toList(), said)
        said.clear()
    }

    @Test fun pagesRestOnlyWhenTheLastScreenIsGone() {
        pages.add("game")
        expect() // the screen that made it is about to start
        pages.start("main")
        expect("run game")
        pages.start("site"); pages.add("wiki"); pages.stop("main")
        expect("run wiki")
        pages.stop("site")
        expect("rest game, wiki")
        pages.start("scripts")
        expect("run game, wiki")
    }

    @Test fun aPageThatComesWhileAScreenIsUpWakesTheTimers() {
        pages.add("game"); pages.start("main"); pages.stop("main")
        said.clear()
        pages.remove("game") // its process was killed meanwhile
        pages.start("main")
        pages.add("next")
        expect("run ", "run next")
        pages.stop("main"); pages.stop("main")
        expect("rest next")
    }

    /** Time as Android counts it, and one call that waits. It comes late when the app was frozen. */
    private inner class Phone {
        var now = 0L
        var waiting: Pair<Runnable, Long>? = null
        val absence = Absence({ now }, { what, ms -> waiting = what to now + ms }, { waiting = null }) { said += "rest" }

        fun until(time: Long) {
            now = time
            val (what, due) = waiting ?: return
            if (due > now) return
            waiting = null
            what.run()
        }
    }

    @Test fun aMinuteAwayEndsTheConnection() {
        val phone = Phone()
        phone.absence.begin()
        phone.until(59_000)
        phone.absence.end()
        phone.until(200_000)
        expect() // a shorter one does not
        phone.absence.begin()
        phone.until(259_999)
        expect()
        phone.until(260_000)
        expect("rest")
        phone.until(900_000)
        expect()
    }

    @Test fun whoComesBackToAFrozenAppIsNotCutOff() {
        val phone = Phone()
        phone.absence.begin()
        phone.until(3_600_000) // thawed, and the player is on the way
        expect()
        phone.absence.end()
        phone.until(3_700_000)
        expect()
        phone.absence.begin()
        phone.until(7_300_000) // thawed for something else
        phone.until(7_305_000)
        expect("rest")
        assertNull(phone.waiting)
        phone.absence.end()
        phone.absence.begin()
        phone.until(7_367_000) // thawed two seconds after the minute, and once more after the moment
        expect()
        phone.until(7_380_000)
        expect()
        phone.absence.end()
        phone.until(7_500_000)
        expect()
    }

    @Test fun aPageThatArrivesAfterTheMinuteLosesItsConnectionAsWell() {
        val phone = Phone()
        phone.absence.again()
        phone.absence.begin()
        phone.absence.again()
        expect()
        phone.until(60_000)
        expect("rest")
        phone.absence.again()
        expect("rest")
        phone.absence.end()
        phone.absence.again()
        expect() // somebody is here
    }
}
