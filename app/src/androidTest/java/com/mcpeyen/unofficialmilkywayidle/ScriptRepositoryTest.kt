package com.mcpeyen.unofficialmilkywayidle

import android.database.sqlite.SQLiteDatabase
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(AndroidJUnit4::class)
class ScriptRepositoryTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val root = File(app.cacheDir, "scripts-" + UUID.randomUUID()).apply { mkdirs() }
    private val legacy = File(root, "webviewgm")
    private var bundle: String? = "// ==UserScript==\n// @name Living Combat\n// ==/UserScript==\nwindow.v = 1"
    private val responses = mutableMapOf<String, String>()
    private val calls = CopyOnWriteArrayList<String>()
    private val url = "https://scripts.test/main"
    private var repo = open()

    private fun open() = UserScriptManager(root, legacy, { bundle }) { request, temp ->
        calls.add(request)
        temp.writeText(responses[request] ?: throw ScriptFailure(ScriptResult.Reason.OFFLINE, "Offline"))
        "text/javascript"
    }

    private fun restart() {
        repo.values.close()
        repo = open()
    }

    @After
    fun cleanup() {
        repo.values.close()
        root.deleteRecursively()
    }

    @Test
    fun engineRulesCacheAndErrorLifetime() = runBlocking {
        repo.setEnabled(repo.all().single { it.isBundled }.filename, false)
        val body = """
            // ==UserScript==
            // @match https://shykai.github.io/game/*
            // @include http*://*.example.com
            // @exclude https://shykai.github.io/game/blocked
            // ==/UserScript==
            throw new Error('test')
        """.trimIndent()
        val id = (repo.addCustom("test", body) as ScriptResult.Ok).script.filename
        repo.addCustom("off", body.replace("shykai.github.io", "off.test"), false)
        val engine = GmScriptEngine(app, repo)
        assertEquals(setOf("https://shykai.github.io", "https://example.com", "https://*.example.com"),
            engine.documentStartScripts().single().origins)
        assertTrue(engine.matches("https://shykai.github.io/game/ok#here"))
        assertFalse(engine.matches("https://shykai.github.io/game/blocked#here"))
        assertFalse(engine.matches("https://off.test/game/ok"))
        val first = engine.documentStartScripts()
        assertTrue(first.single() === engine.documentStartScripts().single())
        val bridge = GmBridge(app, repo.values, repo::report)
        val token = bridge.errorToken(id)
        bridge.runError("forged", "bad")
        assertTrue(repo.runErrors.value.isEmpty())
        bridge.runError(token, "x".repeat(310))
        assertEquals(300, repo.runErrors.value.getValue(id).length)
        bridge.runError(token, null)
        assertTrue(repo.runErrors.value.isEmpty())
        bridge.runError(token, "bad")
        repo.replaceWithContent(id, "test", body + "\n// changed")
        assertTrue(repo.runErrors.value.isEmpty())
        assertNotEquals(first, engine.documentStartScripts())
        repo.setEnabled(id, false)
        assertFalse(engine.matches("https://shykai.github.io/game/ok"))
        assertTrue(engine.documentStartScripts().isEmpty())
        bridge.close()
        engine.detach()
    }

    @Test
    fun unchangedUpdateUsesVerifiedPinsAndRejectsBadReplacement() = runBlocking {
        val library = "https://scripts.test/lib"
        responses[library] = "let n = 42"
        val hash = digest(responses.getValue(library).toByteArray())
        val body = "// ==UserScript==\n// @require $library#sha256-$hash\n// ==/UserScript==\nn"
        responses[url] = body
        val id = (repo.addFromUrl(url) as ScriptResult.Ok).script.filename
        restart()
        assertFalse((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals(listOf(url, library, url), calls)
        responses[url] = body.replace(hash, "wrong")
        assertEquals(ScriptResult.Reason.DEPENDENCY, (repo.update(id) as ScriptResult.Failed).reason)
        assertEquals(body, repo.content(id))
    }

    @Test
    fun firstReadsAreSeededAndToolashaIsLazy() = runBlocking {
        val first = async { repo.all() }
        val second = async { repo.all() }
        val scripts = first.await()
        assertEquals(scripts, second.await())
        val tool = scripts.single { it.filename == "toolasha.js" }
        val builtin = scripts.single { it.isBundled }
        assertFalse(tool.isEnabled)
        assertTrue(builtin.isEnabled)
        assertEquals("bundled-living-combat.js", builtin.filename)
        assertEquals(bundle, repo.content(builtin.filename))
        assertNull(repo.remove(builtin.filename))
        assertTrue(repo.updateAll(true).isEmpty())
        assertTrue(calls.isEmpty())
        assertNull(repo.content(tool.filename))
        responses[tool.url] = "window.tool = 1"
        repo.setEnabled(tool.filename, true)
        assertEquals(listOf(tool.url), calls)
        assertEquals(responses[tool.url], repo.content(tool.filename))
        repo.setEnabled(builtin.filename, false)
        bundle = "window.v = 2"
        restart()
        assertTrue(repo.all().single { it.filename == tool.filename }.isEnabled)
        assertFalse(repo.all().single { it.isBundled }.isEnabled)
        assertEquals(bundle, repo.content(builtin.filename))
    }

    private fun existingInstall() {
        val dir = File(root, "scripts").apply { mkdirs() }
        File(dir, "old.js").writeText("// ==UserScript==\n// @name Old\n// @namespace ns\n// ==/UserScript==\n1")
        File(dir, "toolasha.js").writeText("window.tool = 1")
        File(root, "scripts_config.json").writeText("""
            {"scripts":[
              {"filename":"old.js","name":"Alias","custom":true,"enabled":false,"lastUpdated":22},
              {"filename":"toolasha.js","name":"Toolasha","url":"$url","enabled":true,"lastUpdated":45}
            ]}
        """.trimIndent())
    }

    @Test
    fun upgradePreservesOrderStateAndFilesAndToleratesMissingAsset() = runBlocking {
        existingInstall()
        val scripts = repo.all()
        assertEquals(listOf("old.js", "toolasha.js", "bundled-living-combat.js"), scripts.map { it.filename })
        assertEquals(listOf(false, true, true), scripts.map { it.isEnabled })
        assertEquals("window.tool = 1", repo.content("toolasha.js"))
        assertTrue(calls.isEmpty())
        bundle = null
        restart()
        assertEquals(listOf("toolasha.js"), repo.sources().map { it.info.filename })
        assertNull(repo.content(scripts.last().filename))
        assertTrue(calls.isEmpty())
    }

    @Test
    fun damagedListIsRebuiltFromTheScriptsOnDisk() = runBlocking {
        existingInstall()
        File(root, "scripts/install-1.tmp").writeText("half a download")
        File(root, "scripts_config.json").writeText("{\"scripts\":[{\"filename\"")
        val scripts = repo.all()
        assertEquals(listOf("toolasha.js", "old.js", "bundled-living-combat.js"), scripts.map { it.filename })
        assertEquals("Old", scripts[1].name)
        assertFalse(scripts[1].isEnabled)
        assertFalse(File(root, "scripts/install-1.tmp").exists())
        assertTrue(File(root, "scripts_config.json.damaged").exists())
        restart()
        assertEquals(scripts, repo.all())
    }

    @Test
    fun largeValuesSurviveReopeningAndSubscriptionsAreTokenScoped() = runBlocking {
        val id = (repo.addCustom("storage", "1") as ScriptResult.Ok).script.filename
        val value = JSONObject.quote("z".repeat(3 * 1024 * 1024))
        val bridge = GmBridge(app, repo.values)
        val token = bridge.token(id)
        assertTrue(bridge.setValue(token, "large", value))
        assertNull(bridge.take(token, "forged"))
        assertNull(bridge.begin("forged"))
        assertNull(bridge.changeValues("forged", """{"large":null}""", false))
        bridge.close()
        restart()
        repo.all()
        assertEquals(value, repo.values.get(id, "large"))
    }

    @Test
    fun valuesSurviveUpdateRenameDisableRestartAndUndo() = runBlocking {
        responses[url] = "window.version = 1"
        val script = (repo.addFromUrl(url, "中文") as ScriptResult.Ok).script
        val other = (repo.addCustom("测试", "2") as ScriptResult.Ok).script
        val id = script.filename
        assertNotEquals(other.filename, id)
        val bridge = GmBridge(app, repo.values)
        val token = bridge.token(id)
        assertTrue(bridge.setValue(token, "key,1", "true"))
        assertTrue(bridge.setValue(token, "key,1", """{"v":2}"""))
        assertNull(bridge.getValue(bridge.token(other.filename), "key,1"))
        assertNull(bridge.getValue(null, null))
        bridge.close()
        assertNull(bridge.getValue(token, "key,1"))
        repo.setEnabled(id, false)
        val revision = repo.revision.value
        responses[url] = "window.version = 2"
        assertTrue((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals(revision, repo.revision.value)
        restart()
        repo.setEnabled(id, true)
        repo.replaceWithContent(id, "New name", "3")
        val removed = checkNotNull(repo.remove(id))
        repo.restore(removed)
        restart()
        assertEquals("3", repo.content(id))
        assertEquals("""{"v":2}""", repo.values.get(id, "key,1"))
        repo.remove(id)
        restart()
        repo.all()
        assertNull(repo.values.get(id, "key,1"))
    }

    @Test
    fun migratesLegacyIdentityExactlyOnce() = runBlocking {
        existingInstall()
        SQLiteDatabase.openOrCreateDatabase(legacy, null).use {
            it.execSQL("CREATE TABLE script_has_value(name TEXT, namespace TEXT, valuename TEXT, value TEXT)")
            it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','first','true')")
            it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','second','a string')")
        }
        repo.all()
        assertEquals(JSONObject.quote("true"), repo.values.get("old.js", "first"))
        assertEquals(JSONObject.quote("a string"), repo.values.get("old.js", "second"))
        repo.values.put("old.js", "first", "42")
        repo.values.delete("old.js", "second")
        restart()
        repo.all()
        assertEquals("42", repo.values.get("old.js", "first"))
        assertNull(repo.values.get("old.js", "second"))
    }

    @Test
    fun failuresLeaveInstalledSourceAndRevisionAlone() = runBlocking {
        val body = "window.ok = true"
        responses[url] = body
        val id = (repo.addFromUrl(url) as ScriptResult.Ok).script.filename
        val revision = repo.revision.value
        assertTrue(repo.updateAll(false).isEmpty())
        assertFalse((repo.updateAll(true).getValue(id) as ScriptResult.Ok).changed)
        responses.remove(url)
        assertEquals(ScriptResult.Reason.OFFLINE, (repo.update(id) as ScriptResult.Failed).reason)
        for (invalid in listOf("", "<html>error</html>")) {
            responses[url] = invalid
            assertEquals(ScriptResult.Reason.NOT_A_SCRIPT, (repo.update(id) as ScriptResult.Failed).reason)
        }
        responses[url] = "// ==UserScript==\n// @require /missing\n// ==/UserScript==\n2"
        assertEquals(ScriptResult.Reason.DEPENDENCY, (repo.update(id) as ScriptResult.Failed).reason)
        assertEquals(revision, repo.revision.value)
        restart()
        assertEquals(body, repo.content(id))
        assertTrue(repo.all().single { it.filename == id }.lastError != null)
    }

    @Test
    fun secureMetadataUpdatesCompareActualBodiesAndOnlyActiveOrderMatters() = runBlocking {
        val check = "https://scripts.test/check"
        val download = "https://scripts.test/download"
        val header = "// ==UserScript==\n// @updateURL $check\n// @downloadURL $download\n// ==/UserScript=="
        responses[url] = "$header\nwindow.v = 1"
        val id = (repo.addFromUrl(url) as ScriptResult.Ok).script.filename
        val revision = repo.revision.value
        responses[check] = header
        responses[download] = "$header\nwindow.v = 2"
        assertTrue((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals(listOf(url, check, download), calls)
        assertEquals(responses[download], repo.content(id))
        assertFalse((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals(revision + 1, repo.revision.value)
        repo.reorder(listOf("bundled-living-combat.js", "toolasha.js", id))
        assertEquals(revision + 1, repo.revision.value)
        repo.reorder(listOf(id, "bundled-living-combat.js", "toolasha.js"))
        assertEquals(revision + 2, repo.revision.value)
    }

    @Test
    fun dependenciesArePinnedAndPreparedOffline() = runBlocking {
        val library = "https://scripts.test/lib"
        val resource = "https://scripts.test/resource"
        val body = "// ==UserScript==\n// @require $library\n// @resource r $resource\n// ==/UserScript==\nfoo()"
        responses[library] = "function foo() {}"
        responses[resource] = "hello"
        responses[url] = body
        val id = (repo.addFromUrl(url) as ScriptResult.Ok).script.filename
        val revision = repo.revision.value
        responses.remove(library)
        responses[resource] = "updated"
        assertTrue((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals(revision + 1, repo.revision.value)
        restart()
        calls.clear()
        val source = repo.sources().single { it.info.filename == id }
        assertEquals(listOf("function foo() {}"), source.libraries)
        assertEquals("updated", source.resources.getValue("r").toString(Charsets.UTF_8))
        File(root, "script_dependencies").deleteRecursively()
        assertFalse(repo.sources().any { it.info.filename == id })
        assertTrue(repo.all().single { it.filename == id }.lastError != null)
        assertTrue(calls.isEmpty())
    }
}
