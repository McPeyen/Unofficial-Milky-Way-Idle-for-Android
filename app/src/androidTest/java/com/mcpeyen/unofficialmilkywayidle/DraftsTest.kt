package com.mcpeyen.unofficialmilkywayidle

import android.app.Application
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** What was typed into the script editor and not saved. Each editor stands for one visit. */
@RunWith(AndroidJUnit4::class)
class DraftsTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as Application
    private val scripts = ScriptRepository.get(app)

    private fun <T> onMain(read: () -> T): T {
        var value: T? = null
        instrumentation.runOnMainSync { value = read() }
        @Suppress("UNCHECKED_CAST")
        return value as T
    }

    private fun open(filename: String?): ScriptEditorViewModel {
        val editor = onMain { ScriptEditorViewModel(app).also { it.load(filename) } }
        val end = System.currentTimeMillis() + 5_000
        while (editor.mode.value == null && !editor.isAsking.value) {
            assertTrue("Waited too long", System.currentTimeMillis() < end)
            Thread.sleep(5)
        }
        return editor
    }

    /** Leaves it with this text in it */
    private fun ScriptEditorViewModel.leaveWith(code: String) = onMain { form = form.copy(code = code); saveDraft() }

    @Test fun whateverIsAskedForHappensInThatOrder() {
        try {
            repeat(30) { n ->
                val typed = "$n " + "milk ".repeat(20_000)
                open(null).leaveWith(typed)
                val again = open(null)
                assertEquals("round $n: opened right after leaving", typed, again.form.code)
                onMain { again.form = again.form.copy(code = "$typed more"); again.saveDraft(); again.close() }
                assertEquals("round $n: opened right after discarding", "", open(null).form.code)
            }
        } finally {
            onMain { ScriptEditorViewModel(app).also { it.load(null) }.close() }
        }
    }

    @Test fun aDraftDoesNotGoOverAScriptThatWasReplacedUnlessAsked() {
        fun code(words: String) = "// ==UserScript==\n// @name Cow\n// ==/UserScript==\nconsole.log('$words');\n"
        fun replace(filename: String, words: String) = assertTrue(runBlocking { scripts.replaceWithContent(filename, "Cow", code(words)) } is ScriptResult.Ok)
        val filename = (runBlocking { scripts.addCustom("Cow", code("one")) } as ScriptResult.Ok).script.filename
        try {
            open(filename).leaveWith(code("typed"))
            replace(filename, "two")
            val asked = open(filename)
            assertTrue(asked.isAsking.value)
            onMain { asked.saveDraft() } // left without an answer: the text is still there
            val wanted = open(filename)
            onMain { wanted.answer(true) }
            instrumentation.waitForIdleSync()
            assertEquals(code("typed"), wanted.form.code)
            onMain { wanted.saveDraft() }

            val known = open(filename)
            assertFalse("it was typed over this one now", known.isAsking.value)
            assertEquals(code("typed"), known.form.code)
            replace(filename, "three")
            val unwanted = open(filename)
            onMain { unwanted.answer(false) }
            instrumentation.waitForIdleSync()
            assertEquals(code("three"), unwanted.form.code)
            onMain { unwanted.saveDraft() }
            val last = open(filename)
            assertFalse(last.isAsking.value)
            assertEquals(code("three"), last.form.code)
        } finally {
            onMain { ScriptEditorViewModel(app).also { it.load(filename) }.close() }
            runBlocking { scripts.remove(filename) }
        }
    }
}
