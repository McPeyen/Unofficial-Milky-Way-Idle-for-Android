package com.mcpeyen.unofficialmilkywayidle

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ScriptLogicTest {
    private fun metadata(vararg lines: String) = ScriptMetadata.parse(
        lines.joinToString("\n", "// ==UserScript==\n", "\n// ==/UserScript==") { "// @$it" }
    )

    @Test
    fun forgivingMatchesAndFixedHttpsOrigins() {
        val game = metadata("match *://*www.milkywayidle.com/*   ", "exclude *://*/private")
        assertTrue(game.matches("https://www.milkywayidle.com/game#abc"))
        assertTrue(game.matches("https://foo-www.milkywayidle.com/"))
        assertFalse(game.matches("https://unrelated.test/www.milkywayidle.com/"))
        assertFalse(game.matches("https://www.milkywayidle.com/private#abc"))
        assertEquals(setOf("https://*.milkywayidle.com"), game.origins())
        val sites = metadata("include example.tld/path", "match http*://*.example.com",
            "include shykai.github.io", "match http://old.test", "match https://test.site:8443/game#run")
        assertTrue(sites.matches("https://example.co.uk/path#ignored"))
        assertTrue(sites.matches("https://SHYKAI.github.io"))
        assertTrue(sites.matches("http://example.com/"))
        assertTrue(sites.matches("https://test.site:8443/game#run"))
        assertFalse(sites.matches("https://test.site:8443/game#stop"))
        assertEquals(setOf("https://example.com", "https://*.example.com", "https://shykai.github.io",
            "https://test.site:8443"), sites.origins())
        assertTrue(metadata("include *://*/*", "match *.com/*", "include /^https:/",
            "match https://*.co.uk/*", "match <all_urls>").origins().isEmpty())
        assertTrue(game.names("https://www.milkywayidle.com/game"))
        assertFalse(metadata("match *://*/*").names("https://discord.com/"))
        assertFalse(metadata("match *://*/*", "match https://a.test/*").names("https://discord.com/"))
        assertTrue(metadata("match *foo*").matches("https://test.site/foo"))
        assertTrue(metadata("include /^https://test.site/path$/").matches("https://test.site/path#ignored"))
    }

    @Test
    fun loginsGoOnlyToDeclaredSites() {
        val script = metadata("match https://www.milkywayidle.com/*", "connect api.example.com", "connect *")
        assertTrue(script.declares("www.milkywayidle.com"))
        assertTrue(script.declares("API.example.com"))
        assertTrue(script.declares("eu.api.example.com"))
        assertFalse(script.declares("example.com"))
        assertFalse(script.declares("greasyfork.org"))
        val everywhere = metadata("match *://*/*")
        assertTrue(everywhere.declares("www.milkywayidle.com"))
        assertFalse(everywhere.declares("greasyfork.org"))
    }

    @Test
    fun linksWithCharactersThatBrowsersAcceptAreAccepted() {
        assertEquals("https://sim.test/?data=%7B%22a%22:1%7D%7C%25", ScriptUrls.http("https://sim.test/?data={\"a\":1}|%").toString())
        assertNull(ScriptUrls.http("javascript:alert(1)"))
        assertNull(ScriptUrls.http("https://user:pass@sim.test/"))
        assertEquals("562662", ScriptUrls.greasyForkNumber("https://update.greasyfork.org/scripts/562662/Toolasha.user.js"))
        assertNull(ScriptUrls.greasyForkNumber("https://example.test/scripts/1"))
    }

    @Test
    fun onlyClearlyLowerVersionsCountAsOlder() {
        assertTrue(ScriptVersion.isOlder("1.9", "2.0-beta"))
        assertTrue(ScriptVersion.isOlder("1.9.9", "1.10"))
        assertTrue(ScriptVersion.isOlder("v3", "3.0.1"))
        assertTrue(ScriptVersion.isOlder("20251231", "20260101.2"))
        assertFalse(ScriptVersion.isOlder("2.0", "2.0-beta"))
        assertFalse(ScriptVersion.isOlder("2.0-alpha", "2.0"))
        assertFalse(ScriptVersion.isOlder("2", "2.0.0"))
        assertFalse(ScriptVersion.isOlder("", "2"))
        assertFalse(ScriptVersion.isOlder("1", "latest"))
    }

    @Test
    fun theBuiltInScriptIsDownloadedOnlyForALaterVersion() {
        fun script(version: String, code: String, space: String = "ours") =
            "// ==UserScript==\n// @namespace $space\n// @version $version\n// ==/UserScript==\n$code"
        val meta = ScriptFiles.BUILT_IN + ".meta.js"
        val full = ScriptFiles.BUILT_IN + ".user.js"
        val root = Files.createTempDirectory("built-in").toFile()
        try {
            val responses = mutableMapOf<String, String>()
            val calls = mutableListOf<String>()
            val files = ScriptFiles(root) { url, temp ->
                calls.add(url)
                temp.writeText(responses.getValue(url))
                null
            }.apply { initialize() }
            val own = script("0.14.1", "own")
            fun update() = calls.clear().let { files.updateBuiltIn(own, files.temporary()) }

            for (version in listOf("0.14.1", "0.13.1", "")) { // the same number can be a file for computers
                responses[meta] = script(version, "")
                assertEquals(own, update())
                assertEquals(listOf(meta), calls)
            }
            responses[meta] = script("0.15.0", "")
            responses[full] = script("0.15.0", "later")
            assertEquals(responses[full], update())
            assertEquals(listOf(meta, full), calls)
            for (other in listOf(script("0.14.1", "not there yet"), script("0.15.0", "not ours", "theirs"))) {
                responses[full] = other
                assertEquals(own, update())
            }
            responses[full] = "<html>Too many requests</html>"
            assertThrows(ScriptFailure::class.java) { update() }
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun verifyHashesAndReuseOnlyVerifiedContent() = runBlocking {
        val root = Files.createTempDirectory("pins").toFile()
        val url = "https://example.test/lib?v=1"
        val bytes = "const x = 42;".toByteArray()
        val calls = mutableListOf<String>()
        val files = ScriptFiles(root) { request, temp ->
            calls.add(request)
            temp.writeBytes(bytes)
            "text/javascript"
        }
        try {
            files.initialize()
            fun hash(name: String) = MessageDigest.getInstance(name).digest(bytes)
            val md5 = hash("MD5").joinToString("") { "%02X".format(it) }
            val sha1 = Base64.getEncoder().encodeToString(hash("SHA-1"))
            val sha384 = Base64.getUrlEncoder().withoutPadding().encodeToString(hash("SHA-384"))
            val sha512 = Base64.getEncoder().encodeToString(hash("SHA-512"))
            val meta = metadata("require $url#sha256-" + digest(bytes) + ";md5=$md5,unknown-bad",
                "resource a $url#sha1=$sha1,sha384-$sha384;SHA512=$sha512")
            val pins = files.fetchDependencies(meta, "", emptyMap())
            assertEquals(mapOf(url to digest(bytes)), pins)
            assertEquals(pins, files.fetchDependencies(meta, "", pins))
            assertEquals(listOf(url), calls)
            val bad = metadata("resource a $url#md5=$md5;sha256-wrong")
            val failure = runCatching { files.fetchDependencies(bad, "", pins) }.exceptionOrNull()
            assertEquals(ScriptResult.Reason.DEPENDENCY, (failure as ScriptFailure).reason)
            val cached = root.resolve("script_dependencies").listFiles()!!.single()
            cached.writeBytes(ByteArray(bytes.size))
            assertEquals(pins, files.fetchDependencies(meta, "", pins))
            assertTrue(cached.readBytes().contentEquals(bytes))
            files.fetchDependencies(metadata("require $url#other=1"), "", pins)
            assertEquals(List(4) { url }, calls)
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun parallelFetchIsBoundedAndPreservesOrder() = runBlocking {
        val root = Files.createTempDirectory("libraries").toFile()
        val active = AtomicInteger()
        val peak = AtomicInteger()
        val gate = CountDownLatch(4)
        val files = ScriptFiles(root) { request, temp ->
            val count = active.incrementAndGet()
            peak.updateAndGet { maxOf(it, count) }
            gate.countDown()
            check(gate.await(5, TimeUnit.SECONDS))
            temp.writeText(request.substringAfterLast('/'))
            active.decrementAndGet()
            "text/javascript"
        }
        try {
            files.initialize()
            val urls = (1..11).map { "https://cdn.test/$it" }
            val meta = metadata(*urls.map { "require $it" }.toTypedArray())
            val pins = files.fetchDependencies(meta, "", emptyMap())
            assertEquals(4, peak.get())
            assertEquals(urls, pins.keys.toList())
            val info = ScriptInfo("s", "s", "", "", true, true, false, 0, null)
            assertEquals((1..11).map { it.toString() }, files.prepare(info, meta.header, pins).libraries)
        } finally {
            root.deleteRecursively()
        }
    }

    private class Connection(url: URL) : HttpURLConnection(url) {
        val output = ByteArrayOutputStream()
        override fun disconnect() {}
        override fun connect() {}
        override fun usingProxy() = false
        override fun getOutputStream() = output
        override fun getResponseCode() = if (url.host == "first.test") 307 else 200
        override fun getHeaderField(name: String?) = if (name == "Location") "https://last.test/result" else null
        override fun getInputStream() = "hello".byteInputStream()
    }

    @Test
    fun requestHeadersRedirectAndBinaryTransport() {
        val first = "https://first.test/path"
        val details = JSONObject().put("url", first).put("method", "POST").put("anonymous", true)
            .put("base64", true).put("data", "AP8=").put("user", "u").put("password", "p")
            .put("headers", JSONObject().put("cookie", "b=2")).put("cookie", "c=3").put("nocache", true)
        val sample = Connection(URL(first))
        applyHeaders(sample, details, true, "a=1", "WebView")
        assertEquals("a=1; b=2; c=3", sample.getRequestProperty("Cookie"))
        assertEquals("WebView", sample.getRequestProperty("User-Agent"))
        assertEquals("Basic dTpw", sample.getRequestProperty("Authorization"))
        assertEquals("no-cache", sample.getRequestProperty("Cache-Control"))
        val opened = mutableListOf<Connection>()
        fun run(mode: String): JSONObject {
            opened.clear()
            GmRequests { Connection(it).also(opened::add) }.use { requests ->
                assertTrue(requests.start("token", "id", details.put("redirect", mode)))
                repeat(500) {
                    val message = requests.poll("token", "id")!!
                    if (message.isEmpty()) Thread.sleep(5)
                    else {
                        val event = JSONObject(message)
                        if (event.getString("type") != "progress") return event
                    }
                }
                error("Request stalled")
            }
        }
        assertEquals(first, run("manual").getString("finalUrl"))
        assertEquals(1, opened.size)
        assertEquals("error", run("error").getString("type"))
        assertEquals("https://last.test/result", run("follow").getString("finalUrl"))
        assertTrue(opened.last().output.toByteArray().contentEquals(byteArrayOf(0, -1)))
        assertNull(opened.last().getRequestProperty("Authorization"))
        assertNull(opened.last().getRequestProperty("Cookie"))
    }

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
        assertTrue(js.contains("make(make0, scope(body))"))
        assertTrue(js.contains("2.5-test"))
        assertTrue(js.contains("console.error"))
        assertTrue(js.indexOf("Object.defineProperty(document") in 1 until js.indexOf("DOMContentLoaded"))
        assertTrue(js.contains("privateToken"))
    }

    @Test
    fun timingAndGlobalScopeAreExplicit() {
        fun script(fields: String) = wrapper("// ==UserScript==\n$fields\n// ==/UserScript==\nvar result = this")
        val start = script("// @run-at document-start\n// @grant none")
        assertTrue(start.contains("if (!document.head || started) return"))
        assertFalse(start.contains("privateToken"))
        assertTrue(start.contains("call(fn, window, given)"))
        val idle = script("// @run-at document-idle")
        assertTrue(script("// @run-at context-menu").contains("readyState === 'complete'"))
        assertTrue(script("// @run-at document-body").contains("if (!document.body || started) return"))
        assertTrue(script("// @grant GM_info").contains("Tampermonkey"))
        assertTrue(idle.contains("readyState === 'complete'"))
        assertTrue(idle.contains("setTimeout(start, 1500)"))
        assertTrue(script("// @unwrap").contains("el.textContent = body"))
        assertFalse(wrapper("var Library = 1").contains("make(make0"))
    }
}
