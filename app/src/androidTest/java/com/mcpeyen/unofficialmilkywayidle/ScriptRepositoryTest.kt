package com.mcpeyen.unofficialmilkywayidle

import android.database.sqlite.SQLiteDatabase
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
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
    private var bundle: String? = "// ==UserScript==\n// @name Milky Way Animated\n// ==/UserScript==\nwindow.v = 1"
    private val builtIn = "bundled-milky-way-animated.js"
    private val builtInCheck = ScriptFiles.BUILT_IN + ".meta.js"
    private val builtInFile = ScriptFiles.BUILT_IN + ".user.js"
    private val responses = mutableMapOf(builtInCheck to "// ==UserScript==\n// @name Milky Way Animated\n// ==/UserScript==")
    private val calls = CopyOnWriteArrayList<String>()
    private val url = "https://scripts.test/main"
    private var onFetch: (String) -> Unit = {}
    private var repo = open()

    private fun open() = UserScriptManager(root, legacy, { bundle }) { request, temp ->
        calls.add(request)
        onFetch(request)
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
        assertEquals("bundled-milky-way-animated.js", builtin.filename)
        assertEquals(bundle, repo.content(builtin.filename))
        assertNull(repo.remove(builtin.filename))
        assertTrue(calls.isEmpty())
        assertEquals(setOf(builtin.filename), repo.updateAll(true).keys)
        assertEquals(listOf(builtInCheck), calls)
        calls.clear()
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
        assertEquals(listOf("old.js", "toolasha.js", "bundled-milky-way-animated.js"), scripts.map { it.filename })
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
        assertEquals(listOf("toolasha.js", "old.js", "bundled-milky-way-animated.js"), scripts.map { it.filename })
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
    fun hugeOldValuesAndLibrariesAreImported() = runBlocking {
        val library = "https://scripts.test/lib"
        val size = 3 * 1024 * 1024
        existingInstall()
        File(root, "scripts/old.js").writeText(
            "// ==UserScript==\n// @name Old\n// @namespace ns\n// @require $library\n// ==/UserScript==\n1"
        )
        SQLiteDatabase.openOrCreateDatabase(legacy, null).use {
            it.execSQL("CREATE TABLE script_has_value(name TEXT, namespace TEXT, valuename TEXT, value TEXT)")
            it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','huge',?)", arrayOf("é".repeat(size)))
            it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','small','x')")
            it.execSQL("CREATE TABLE script_has_require(downloadurl TEXT, content TEXT)")
            it.execSQL("INSERT INTO script_has_require VALUES (?,?)", arrayOf(library, "/*" + "é".repeat(size) + "*/"))
        }
        repo.all()
        assertEquals(size + 2, repo.values.get("old.js", "huge")?.length)
        assertEquals("\"x\"", repo.values.get("old.js", "small"))
        repo.setEnabled("old.js", true)
        assertEquals(size + 4, repo.sources().single { it.info.filename == "old.js" }.libraries.single().length)
        assertNull(repo.all().single { it.filename == "old.js" }.lastError)
    }

    @Test
    fun oldValuesAreImportedAfterTheOldAppWasClosedDuringAWrite() = runBlocking {
        existingInstall()
        val live = File(root, "live")
        SQLiteDatabase.openOrCreateDatabase(live, null).use {
            it.rawQuery("PRAGMA journal_mode=DELETE", null).use { mode -> mode.moveToFirst() }
            it.execSQL("CREATE TABLE script_has_value(name TEXT, namespace TEXT, valuename TEXT, value TEXT)")
            it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','first','before')")
            for (i in 1..200) it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','n$i',?)", arrayOf("x".repeat(4000)))
            it.execSQL("PRAGMA cache_size=1")
            it.beginTransaction()
            it.execSQL("UPDATE script_has_value SET value='half' || value")
            live.copyTo(legacy, overwrite = true)
            File(live.path + "-journal").copyTo(File(legacy.path + "-journal"), overwrite = true)
            it.endTransaction()
        }
        assertTrue(File(legacy.path + "-journal").length() > 0)
        repo.all()
        assertEquals("\"before\"", repo.values.get("old.js", "first"))
        assertEquals(201, repo.values.keys("old.js").size)
        assertTrue(legacy.exists())
    }

    @Test
    fun damagedValuesAreSetAsideAndOldOnesDoNotReturn() = runBlocking {
        existingInstall()
        SQLiteDatabase.openOrCreateDatabase(legacy, null).use {
            it.execSQL("CREATE TABLE script_has_value(name TEXT, namespace TEXT, valuename TEXT, value TEXT)")
            it.execSQL("INSERT INTO script_has_value VALUES ('Old','ns','first','before')")
        }
        repo.all()
        repo.values.put("old.js", "first", "2")
        repo.values.close()
        File(root, "gm-values.db").writeText("not a database ".repeat(400))
        repo = open()
        assertEquals(3, repo.all().size)
        assertNull(repo.values.get("old.js", "first"))
        assertTrue(File(root, "gm-values.db.damaged").exists())
        repo.values.put("old.js", "first", "3")
        restart()
        repo.all()
        assertEquals("3", repo.values.get("old.js", "first"))
    }

    @Test
    fun installingAgainUpdatesTheScriptThatIsThere() = runBlocking {
        val page = "https://greasyfork.org/en/scripts/12-tool/code/script.user.js"
        val served = "https://update.greasyfork.org/scripts/12/A%20Tool.user.js"
        val elsewhere = "https://scripts.test/copy"
        val header = "// ==UserScript==\n// @name Tool\n// @namespace me\n// ==/UserScript=="
        responses[page] = "$header\n1"
        responses[served] = "$header\n2"
        responses[elsewhere] = "$header\n3"
        val id = (repo.addFromUrl(page, "My name") as ScriptResult.Ok).script.filename
        repo.values.put(id, "key", "1")
        for ((address, code) in listOf(served to "2", elsewhere to "3")) {
            val again = (repo.addFromUrl(address) as ScriptResult.Ok).script
            assertEquals(id, again.filename)
            assertEquals("My name", again.name)
            assertEquals("$header\n$code", repo.content(id))
        }
        assertEquals("1", repo.values.get(id, "key"))
        responses["https://scripts.test/other"] = "$header\n4".replace("@name Tool", "@name Another")
        assertNotEquals(id, (repo.addFromUrl("https://scripts.test/other") as ScriptResult.Ok).script.filename)
    }

    @Test
    fun missingLibrariesOfUpgradedScriptsAreFetchedByTheNextCheck() = runBlocking {
        val library = "https://scripts.test/lib"
        File(root, "scripts").mkdirs()
        File(root, "scripts/own.js").writeText("// ==UserScript==\n// @require $library\n// ==/UserScript==\nfoo()")
        File(root, "scripts_config.json").writeText("""
            {"scripts":[{"filename":"own.js","name":"Own","custom":true,"enabled":true,"lastUpdated":22}]}
        """.trimIndent())
        repo.setEnabled("bundled-milky-way-animated.js", false)
        assertTrue(repo.sources().isEmpty())
        val revision = repo.revision.value
        assertTrue(repo.updateAll(false).getValue("own.js") is ScriptResult.Failed)
        assertEquals(revision, repo.revision.value)
        assertTrue("Not again right away", repo.updateAll(false).isEmpty())
        responses[library] = "function foo() {}"
        assertTrue((repo.updateAll(true).getValue("own.js") as ScriptResult.Ok).changed)
        assertEquals(revision + 1, repo.revision.value)
        assertEquals(listOf("function foo() {}"), repo.sources().single().libraries)
        assertTrue(repo.updateAll(false).isEmpty())
    }

    @Test
    fun aScriptSwitchedOffDuringItsRepairStaysOff() = runBlocking {
        val library = "https://scripts.test/lib"
        File(root, "scripts").mkdirs()
        File(root, "scripts/own.js").writeText("// ==UserScript==\n// @require $library\n// ==/UserScript==\nfoo()")
        File(root, "scripts_config.json").writeText("""
            {"scripts":[{"filename":"own.js","name":"Own","custom":true,"enabled":true,"lastUpdated":22}]}
        """.trimIndent())
        repo.sources()
        responses[library] = "function foo() {}"
        onFetch = { runBlocking { repo.setEnabled("own.js", false) } }
        repo.updateAll(false)
        assertEquals(listOf(library), calls - builtInCheck)
        assertFalse(repo.all().single { it.filename == "own.js" }.isEnabled)
    }

    @Test
    fun switchingOnAScriptThatIsBeingUpdatedWorks() = runBlocking {
        responses[url] = "window.tool = 1"
        val id = (repo.addFromUrl(url, "Tool", false) as ScriptResult.Ok).script.filename
        responses[url] = "window.tool = 2"
        var tap: Job? = null
        onFetch = {
            onFetch = {}
            tap = CoroutineScope(Dispatchers.IO).launch { repo.setEnabled(id, true) }
            Thread.sleep(300)
        }
        assertTrue((repo.update(id) as ScriptResult.Ok).changed)
        checkNotNull(tap).join()
        assertTrue(repo.all().single { it.filename == id }.isEnabled)
        assertEquals("window.tool = 2", repo.content(id))
    }

    @Test
    fun updatesNeverGoBackToAnOlderVersion() = runBlocking {
        fun version(number: String, code: String) = "// ==UserScript==\n// @version $number\n// ==/UserScript==\n$code"
        responses[url] = version("2.0-beta", "1")
        val id = (repo.addFromUrl(url) as ScriptResult.Ok).script.filename
        responses[url] = version("1.9", "2")
        assertFalse((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals(version("2.0-beta", "1"), repo.content(id))
        responses[url] = version("2.0", "3")
        assertTrue((repo.update(id) as ScriptResult.Ok).changed)
        assertEquals("2.0", repo.all().single { it.filename == id }.version)
        responses[url] = version("1.0", "4")
        assertTrue("Choosing a link yourself always counts", (repo.replaceWithUrl(id, "Tool", url) as ScriptResult.Ok).changed)
    }

    private fun animated(version: String, code: String) =
        "// ==UserScript==\n// @name Milky Way Animated\n// @namespace milky-way-animated\n// @version $version\n// ==/UserScript==\n$code"

    private fun publish(version: String, code: String) {
        responses[builtInCheck] = animated(version, "")
        responses[builtInFile] = animated(version, code)
    }

    private suspend fun animatedInfo() = repo.all().single { it.isBundled }

    @Test
    fun theBuiltInScriptTakesLaterVersionsUntilTheAppHasThem() = runBlocking {
        bundle = animated("1.0", "own")
        publish("1.0", "for computers")
        assertFalse((repo.updateAll(false).getValue(builtIn) as ScriptResult.Ok).changed)
        assertEquals(bundle, repo.content(builtIn))
        assertEquals("Nothing says it was updated", 0L, animatedInfo().lastUpdated)
        restart()
        assertTrue("Not again right away", repo.updateAll(false).isEmpty())

        val revision = repo.revision.value
        publish("1.1", "later")
        assertTrue((repo.updateAll(true).getValue(builtIn) as ScriptResult.Ok).changed)
        assertEquals(revision + 1, repo.revision.value)
        assertEquals(animated("1.1", "later"), repo.sources().single().content)
        calls.clear()
        responses.clear()
        restart()
        assertEquals(animated("1.1", "later"), repo.sources().single().content)
        assertEquals("1.1", animatedInfo().version)
        assertTrue(animatedInfo().isEnabled && animatedInfo().lastUpdated > 0)
        assertTrue(calls.isEmpty())
        assertTrue(repo.update(builtIn) is ScriptResult.Failed)
        assertNull("It still works", animatedInfo().lastError)

        repo.setEnabled(builtIn, false)
        bundle = animated("1.1", "own")
        restart()
        assertEquals(bundle, repo.content(builtIn))
        assertFalse(animatedInfo().isEnabled)
        assertEquals(0L, animatedInfo().lastUpdated)
        assertFalse(File(root, "scripts/$builtIn").exists())
    }

    @Test
    fun aDamagedUpdateOfTheBuiltInScriptIsNotUsed() = runBlocking {
        bundle = animated("1.0", "own")
        publish("1.1", "later")
        repo.updateAll(false)
        File(root, "scripts/$builtIn").writeText(animated("1.1", "lat"))
        restart()
        assertEquals(bundle, repo.content(builtIn))
        assertEquals("1.0", animatedInfo().version)
        assertTrue((repo.update(builtIn) as ScriptResult.Ok).changed)
        File(root, "scripts_config.json").writeText("{")
        restart()
        assertEquals(listOf("toolasha.js", builtIn), repo.all().map { it.filename })
        assertEquals(bundle, repo.content(builtIn))
    }

    @Test
    fun installingItFromGreasyForkUpdatesTheBuiltInScript() = runBlocking {
        bundle = animated("1.0", "own")
        publish("1.1", "later")
        repo.setEnabled(builtIn, false)
        val page = "https://greasyfork.org/en/scripts/614091-milky-way-animated/code/script.user.js"
        val elsewhere = "https://scripts.test/animated"
        responses[page] = animated("1.1", "later")
        responses[elsewhere] = animated("1.2", "test")
        assertEquals(builtIn, (repo.addFromUrl(page, "Mine") as ScriptResult.Ok).script.filename)
        assertEquals(2, repo.all().size)
        assertTrue(animatedInfo().isEnabled)
        assertEquals(animated("1.1", "later"), repo.content(builtIn))
        assertNotEquals("A test version stays one of its own", builtIn, (repo.addFromUrl(elsewhere) as ScriptResult.Ok).script.filename)
        assertEquals(animated("1.1", "later"), repo.content(builtIn))
    }

    @Test
    fun aRunningScriptKeepsTheSitesItWasStartedWith() {
        fun reaching(site: String) = ScriptMetadata.parse("// ==UserScript==\n// @connect $site\n// ==/UserScript==\n1")
        val bridge = GmBridge(app, repo.values)
        val first = bridge.token("a.js", reaching("one.test"))
        assertEquals(first, bridge.token("a.js", reaching("one.test")))
        assertNotEquals(first, bridge.token("a.js", reaching("two.test")))
        assertEquals(first, bridge.token("a.js", reaching("one.test")))
        assertNotEquals(first, bridge.token("b.js", reaching("one.test")))
        bridge.close()
    }

    @Test
    fun beingOfflineDoesNotPostponeTheNextCheck() = runBlocking {
        existingInstall()
        assertTrue(repo.updateAll(false).getValue("toolasha.js") is ScriptResult.Failed)
        responses[url] = "window.tool = 2"
        assertTrue((repo.updateAll(false).getValue("toolasha.js") as ScriptResult.Ok).changed)
        assertTrue(repo.updateAll(false).isEmpty())
    }

    @Test
    fun failuresLeaveInstalledSourceAndRevisionAlone() = runBlocking {
        val body = "window.ok = true"
        responses[url] = body
        val id = (repo.addFromUrl(url) as ScriptResult.Ok).script.filename
        val revision = repo.revision.value
        assertFalse(id in repo.updateAll(false))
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
        repo.reorder(listOf("bundled-milky-way-animated.js", "toolasha.js", id))
        assertEquals(revision + 1, repo.revision.value)
        repo.reorder(listOf(id, "bundled-milky-way-animated.js", "toolasha.js"))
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
