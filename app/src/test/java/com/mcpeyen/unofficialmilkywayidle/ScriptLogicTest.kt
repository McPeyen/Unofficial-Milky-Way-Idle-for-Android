package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ScriptLogicTest {
    @Test
    fun parsesOnlyTheBlockAndKeepsDeclarationOrder() {
        val source = """
            // @version ignored
            // ==UserScript==
            // @name 中文
            // @version 1.2-beta
            // @require ./z
            // @require https://scripts.test/a
            // @resource  icon   ../image.png
            // @updateURL http://insecure.test/update
            // @downloadURL https://scripts.test/new
            // @noframes
            // ==/UserScript==
            // @version ignored
        """.trimIndent().replace("\n", "\r\n")
        val meta = ScriptMetadata.parse("\uFEFF$source")
        assertEquals("中文", meta.name)
        assertEquals("1.2-beta", meta.version)
        assertTrue(meta.noFrames)
        assertFalse(meta.raw)
        assertFalse(meta.unwrap)
        assertNull(meta.updateUrl)
        assertEquals("https://scripts.test/new", meta.downloadUrl)
        assertEquals(listOf("./z", "https://scripts.test/a"), meta.requires)
        assertEquals("../image.png", meta.resources["icon"])
        val urls = meta.dependencies("https://scripts.test/v1/main")
        assertEquals("https://scripts.test/v1/z", urls["./z"])
        assertEquals("https://scripts.test/image.png", urls["../image.png"])
    }

    @Test
    fun badMetadataCannotTurnIntoAGlobalLibrary() {
        assertTrue(ScriptMetadata.parse("window.library = 1").raw)
        assertThrows(ScriptFailure::class.java) { ScriptMetadata.parse("// ==UserScript==\nalert(1)") }
        val bad = ScriptMetadata.parse("// ==UserScript==\n// @resource icon\n// ==/UserScript==")
        assertEquals(ScriptResult.Reason.DEPENDENCY,
            assertThrows(ScriptFailure::class.java) { bad.dependencies("") }.reason)
        for (text in listOf("\uFEFF \n", "  <!DOCTYPE html>", "<!-- warning -->\n<HTML>")) {
            assertEquals(ScriptResult.Reason.NOT_A_SCRIPT,
                assertThrows(ScriptFailure::class.java) { ScriptMetadata.validate(text) }.reason)
        }
    }

    @Test
    fun normalizesOnlyForkPagesAndKeepsSignedDownloadUrls() {
        for (host in listOf("greasyfork.org", "sleazyfork.org")) {
            for (path in listOf("en/scripts/123-name", "zh-CN/scripts/123", "scripts/123")) {
                val expected = "https://$host/$path/code/script.user.js"
                assertEquals(expected, ScriptUrls.normalize("http://$host/$path/code/?a=1#test"))
                assertEquals(expected, ScriptUrls.normalize("$host/$path"))
                assertEquals(expected, ScriptUrls.normalize(expected))
            }
        }
        val signed = "https://example.test/content?file=1%2F2&auth=foo"
        assertEquals(signed, ScriptUrls.normalize(signed))
        assertEquals("http://localhost:8080/script", ScriptUrls.normalize("http://localhost:8080/script"))
        assertNull(ScriptUrls.normalize("file:///tmp/script"))
        assertNull(ScriptUrls.normalize("javascript:alert(1)"))
        assertNull(ScriptUrls.normalize("not a url"))
    }

    @Test
    fun matchSeparatesHostsFromPathsAndExclusionsWin() {
        val meta = ScriptMetadata.parse("""
            // ==UserScript==
            // @match *://*.game.test/play/*
            // @include https://other.test/?x=*
            // @exclude *://*/private/*
            // @exclude /^https:\/\/other\.test\/\?x=blocked/
            // ==/UserScript==
        """.trimIndent())
        fun matches(url: String) = meta.positives.any { Regex(it).containsMatchIn(url) } &&
            meta.negatives.none { Regex(it).containsMatchIn(url) }
        assertTrue(matches("https://game.test/play/"))
        assertTrue(matches("http://a.b.game.test:8000/play/123?a=1#here"))
        assertTrue(matches("https://other.test/?x=ok"))
        assertFalse(matches("https://other.test/?x=blocked"))
        assertFalse(matches("https://game.test/play/private/abc"))
        assertFalse(matches("https://game.test.bad/play/"))
        assertFalse(matches("https://badgame.test/play/"))
        assertFalse(matches("ftp://game.test/play/"))
        assertFalse(matches("https://other.test/ax=ok"))
    }

    private fun wrapper(body: String, libraries: List<String> = emptyList()): String {
        val info = ScriptInfo("test.js", "A \"quoted\" name", "", "", true, true, false, 0, null)
        val source = ScriptSource(info, ScriptMetadata.parse(body), body, libraries, emptyMap())
        return GmScriptInjector.build(source, "myBridge", "privateToken", "2.5-test")
    }

    @Test
    fun wrapperUsesOneQuotedFunctionBodyAndAnEarlyDocumentGuard() {
        val lib = "const x = 1; class Shared {} // library"
        val code = "// ==UserScript==\n// @noframes\n// @match https://game.test/*\n// ==/UserScript==\n" +
            "\"use strict\";\nnew Shared(); const text = '</script>\u0060\u0024{'; // trailing"
        val js = wrapper(code, listOf(lib))
        assertTrue(js.contains(JSONObject.quote("$lib\n;\n$code\n")))
        assertTrue(js.contains("window !== window.top && true"))
        assertTrue(js.contains("location.href"))
        assertTrue(js.contains("new Function("))
        assertTrue(js.contains("2.5-test"))
        assertTrue(js.contains("console.error"))
        assertTrue(js.indexOf("Object.defineProperty(document") in 1 until js.indexOf("DOMContentLoaded"))
        assertTrue(js.contains("privateToken"))
    }

    @Test
    fun timingAndGlobalScopeAreExplicit() {
        fun script(fields: String) = wrapper("// ==UserScript==\n$fields\n// ==/UserScript==\nvar result = this")
        val start = script("// @run-at document-start\n// @grant none")
        assertFalse(start.contains("DOMContentLoaded"))
        assertFalse(start.contains("privateToken"))
        assertTrue(start.contains("fn.call(window"))
        val idle = script("// @run-at document-idle")
        assertTrue(idle.contains("readyState === 'complete'"))
        assertTrue(idle.contains("setTimeout(run, 0)"))
        assertTrue(script("// @unwrap").contains("el.textContent = body"))
        assertFalse(wrapper("var Library = 1").contains("new Function("))
    }
}
