package com.mcpeyen.unofficialmilkywayidle

import org.junit.Assert.assertEquals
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
}
