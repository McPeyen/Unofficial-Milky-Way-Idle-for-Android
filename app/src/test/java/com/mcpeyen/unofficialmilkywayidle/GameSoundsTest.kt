package com.mcpeyen.unofficialmilkywayidle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GameSoundsTest {
    private var now = 100L
    private val queue = SoundQueue { now }
    private val samples = mapOf("done" to 1, "hit_stab" to 2, "rare" to 3)
    private val heard = mutableListOf<Int>()

    @Test
    fun decoderCanFinishBeforeTheLastLoadReturns() {
        queue.play("hit_stab") { heard.add(it) }
        queue.ready(2)
        assertTrue(heard.isEmpty())
        queue.register(samples)
        queue.ready(1)
        queue.play("done") { heard.add(it) }
        assertEquals(listOf(2, 1), heard)
    }

    @Test
    fun waitForTheRightSampleAndKeepOnlyTheLastStroke() {
        queue.register(samples)
        queue.play("hit_stab") { heard.add(-1) }
        queue.ready(1)
        assertTrue(heard.isEmpty())
        queue.play("hit_stab") { heard.add(it) }
        queue.ready(2)
        assertEquals(listOf(2), heard)
    }

    @Test
    fun aNewPageHearsNothingOfTheOldOne() {
        queue.play("rare", keep = true) { heard.add(it) }
        queue.forget()
        queue.register(samples)
        queue.ready(3)
        assertTrue(heard.isEmpty())
    }

    @Test
    fun aSlowLoadStillPreviewsOnceWithoutReplayingOldHits() {
        queue.play("done", keep = true) { heard.add(-1) }
        queue.play("done", keep = true) { heard.add(it) }
        queue.play("rare", keep = true) { heard.add(it) }
        queue.play("done") { heard.add(-2) }
        queue.play("hit_stab") { heard.add(it) }
        now += 900
        queue.register(samples)
        queue.ready(2)
        queue.ready(1)
        queue.ready(3)
        assertEquals(listOf(1, 3), heard)
    }
}
