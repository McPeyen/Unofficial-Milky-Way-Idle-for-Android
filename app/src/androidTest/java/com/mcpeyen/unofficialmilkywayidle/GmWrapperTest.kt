package com.mcpeyen.unofficialmilkywayidle

import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class GmWrapperTest {
    private class Signal {
        private val latch = CountDownLatch(1)
        private var result = ""

        @JavascriptInterface
        fun done(value: String) {
            result = value
            latch.countDown()
        }

        fun await(expected: String) {
            assertTrue("No result for $expected", latch.await(15, TimeUnit.SECONDS))
            assertEquals(expected, result)
        }
    }

    /** These pages have no screen, and the app stops the timers of all pages when the last screen goes */
    @Before fun wakeTimers() = InstrumentationRegistry.getInstrumentation().run {
        runOnMainSync { WebView(targetContext).run { resumeTimers(); destroy() } }
    }

    @Test
    fun twoViewsReceiveOnlyTheirOwnChangesAndReportPerScript() = runBlocking {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val root = File(context.cacheDir, UUID.randomUUID().toString()).apply { mkdirs() }
        val repo = UserScriptManager(root, File(root, "legacy"), { null })
        val program = """
            // ==UserScript==
            // @name test
            // @version 2
            // @match https://game.test/*
            // @run-at document-body
            // ==/UserScript==
            if (location.pathname === '/reader') {
                let count = 0;
                globalThis.GM_addValueChangeListener("k", (key, old, value, remote) => {
                    window.signal.done(JSON.stringify([++count, key, old, value, remote]));
                });
                for (const name of Object.getOwnPropertyNames(window)) {
                    if (name.startsWith('mwi_') && typeof window[name] === 'function') window[name]('forged');
                }
            } else (async () => {
                const check = ok => { if (!ok) throw Error("bad API result"); };
                check(document.body && GM.info.script.version === '2' && globalThis.GM_info === GM_info);
                check(!window.GM_getValue && globalThis.GM_getValue === GM_getValue);
                GM_setValues({k:42, missing:null, yes:true, ['__proto__']:'safe'});
                check(GM_getValues(null).k === 42 && GM_getValues(['__proto__']).__proto__ === 'safe');
                const defaults = await GM.getValues({k:1, missing:4, fallback:'ok'});
                check(defaults.k === 42 && defaults.missing === null && defaults.fallback === 'ok');
                await GM.setValues({other:[1,2]});
                check(GM_getValues(['other']).other[1] === 2);
                GM_deleteValues(['other','missing']);
                await GM.deleteValues(['yes']);
                check(Object.keys(await GM.getValues()).length === 2);
                let events = 0;
                window.addEventListener('mwi-menu-commands', () => ++events);
                GM_registerMenuCommand('first', () => {}, {id:'x'});
                GM_registerMenuCommand('second', () => {}, {id:'y'});
                GM_registerMenuCommand('new', () => {}, {id:'x', title:'tip', autoClose:false});
                const menu = window.__mwiMenuCommands;
                check(menu.length === 2 && menu[0].caption === 'new' && !menu[0].autoClose && menu[0].title === 'tip');
                GM_unregisterMenuCommand('x');
                check(events === 4 && menu.length === 1);
                let closed = 0;
                const tab = GM_openInTab('/tab');
                tab.onclose = () => ++closed;
                tab.close(); tab.close();
                check(tab.closed && closed === 1);
                window.signal.done('sent');
            })().catch(e => window.signal.done(String(e)));
        """.trimIndent()
        val bad = "// ==UserScript==\n// @grant none\n// ==/UserScript==\n"
        val syntax = (repo.addCustom("syntax", bad + "let = ;") as ScriptResult.Ok).script.filename
        val runtime = (repo.addCustom("throws", bad + "throw Error('top level')") as ScriptResult.Ok).script.filename
        assertTrue(repo.addCustom("test", program) is ScriptResult.Ok)
        val opened = Signal()
        val views = mutableListOf<Pair<GmScriptEngine, WebView>>()
        suspend fun load(path: String): Signal {
            val engine = GmScriptEngine(context, repo)
            engine.onOpenTab = { opened.done(if (Looper.myLooper() == Looper.getMainLooper()) it else "wrong thread") }
            val scripts = engine.documentStartScripts().joinToString("\n") { it.source }
            val loaded = Signal()
            val signal = Signal()
            instrumentation.runOnMainSync {
                val view = WebView(context)
                views.add(engine to view)
                view.settings.javaScriptEnabled = true
                engine.attach(view)
                view.addJavascriptInterface(signal, "signal")
                view.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) {
                        view.evaluateJavascript("$scripts\n'loaded'") { loaded.done(it) }
                    }
                }
                view.loadDataWithBaseURL("https://game.test/$path", "<body></body>", "text/html", "UTF-8", null)
            }
            loaded.await("\"loaded\"")
            return signal
        }
        try {
            val reader = load("reader")
            assertTrue(repo.runErrors.value.getValue(syntax).contains("SyntaxError"))
            assertTrue(repo.runErrors.value.getValue(runtime).contains("top level"))
            load("writer").await("sent")
            reader.await("""[1,"k",null,42,true]""")
            opened.await("https://game.test/tab")
        } finally {
            instrumentation.runOnMainSync {
                for ((engine, view) in views) {
                    engine.detach()
                    view.destroy()
                }
            }
            repo.values.close()
            root.deleteRecursively()
        }
        Unit
    }

    @Test
    fun chromiumSerializesUploadsAndLazilyDecodesResponses() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val result = Signal()
        val js = """
            (async () => {
                const report = e => window.signal.done(String(e));
                ${GmApi.source}
                let request, events, started = 0;
                const native = new Proxy({
                    begin: () => 'hook',
                    request(token, id, json) {
                        request = JSON.parse(json);
                        const xml = '<book/>';
                        events = [{type:'progress', data:btoa(xml)}, {type:'load', loaded:xml.length,
                            status:200, mime:'application/xml', finalUrl:'https://game.test/end'}];
                        return true;
                    },
                    poll: () => JSON.stringify(events.shift())
                }, {get: (obj,key) => obj[key] || (() => {})});
                const {GM, GM_download} = createApi(native, 'secret', {}, {});
                const check = ok => { if (!ok) throw Error('bad request ' + JSON.stringify(request)); };
                async function send(data, options) {
                    const promise = GM.xmlHttpRequest({method:'POST', url:'/start', data,
                        onloadstart:() => ++started, ...options});
                    check(typeof promise.abort === 'function');
                    return await promise;
                }
                const r = await send(new URLSearchParams({a:'a b'}), {responseType:'stream'});
                check(started === 1 && atob(request.data) === 'a=a+b');
                check(request.headers['Content-Type'].startsWith('application/x-www-form-urlencoded'));
                check(typeof Object.getOwnPropertyDescriptor(r,'response').get === 'function');
                check(r.response === '<book/>' && r.responseText === r.response && r.responseXML.documentElement.tagName === 'book');
                check(r.responseXML === r.responseXML && r.finalUrl.endsWith('/end'));
                const form = new FormData();
                form.append('file', new Blob(['ok']), 'f.txt');
                await send(form);
                const boundary = request.headers['Content-Type'].split('boundary=')[1];
                check(boundary && atob(request.data).includes('--' + boundary));
                const bytes = new Uint8Array([1,0,255,2]).subarray(1,3);
                for (const data of [bytes, bytes.slice().buffer, new Blob([bytes]), '\x00\xff']) {
                    const response = await send(data, {binary:true, responseType:'arraybuffer'});
                    check(request.data === 'AP8=' && response.response.byteLength === 7);
                }
                await send('plain', {headers:{'content-type':'custom'}});
                check(!request.base64 && request.data === 'plain' && Object.keys(request.headers).length === 1);
                const files = [];
                document.addEventListener('click', e => { e.preventDefault(); files.push(e.target.download); }, true);
                GM_download({blob:new Blob(['x']), name:'a'});
                GM_download('data:text/plain,ok', 'b');
                check(files.join() === 'a,b');
                window.signal.done('ok');
            })().catch(e => window.signal.done(String(e)));
        """.trimIndent()
        var webView: WebView? = null
        try {
            instrumentation.runOnMainSync {
                val view = WebView(instrumentation.targetContext)
                webView = view
                view.settings.javaScriptEnabled = true
                view.addJavascriptInterface(result, "signal")
                view.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) = view.evaluateJavascript(js, null)
                }
                view.loadDataWithBaseURL("https://game.test/", "<body></body>", "text/html", "UTF-8", null)
            }
            result.await("ok")
        } finally {
            instrumentation.runOnMainSync { webView?.destroy() }
        }
    }

    @Test
    fun bodyRunsOnceBeforeEndAndIdleWaitsForLoad() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val result = Signal()
        fun script(timing: String, code: String): String {
            val body = "// ==UserScript==\n// @grant none\n// @run-at $timing\n// ==/UserScript==\n$code"
            val info = ScriptInfo(timing, timing, "", "", true, true, false, 0, null)
            val source = ScriptSource(info, ScriptMetadata.parse(body), body, emptyList(), emptyMap())
            return GmScriptInjector.build(source, "unused", "unused", "test")
        }
        val scripts = listOf(
            script("document-start", "window.steps = [document.body ? 'late' : 'start']"),
            script("document-body", "steps.push(document.body ? 'body' : 'early')"),
            script("document-end", "steps.push('end')"),
            script("context-menu", "steps.push(document.readyState); window.signal.done(steps.join())")
        ).joinToString("\n")
        val html = "<html><head><script>$scripts\n$scripts</script></head><body><p>ready</p></body></html>"
        var webView: WebView? = null
        try {
            instrumentation.runOnMainSync {
                val view = WebView(instrumentation.targetContext)
                webView = view
                view.settings.javaScriptEnabled = true
                view.addJavascriptInterface(result, "signal")
                view.loadDataWithBaseURL("https://game.test/", html, "text/html", "UTF-8", null)
            }
            result.await("start,body,end,complete")
        } finally {
            instrumentation.runOnMainSync { webView?.destroy() }
        }
    }

    @Test
    fun earlyScriptsHaveAHeadAndStillComeBeforeThePagesFirstScript() {
        assumeTrue(WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val result = Signal()
        fun script(name: String, code: String): String {
            val body = "// ==UserScript==\n// @grant none\n// @run-at document-start\n// ==/UserScript==\n$code"
            val info = ScriptInfo(name, name, "", "", true, true, false, 0, null)
            val source = ScriptSource(info, ScriptMetadata.parse(body), body, emptyList(), emptyMap())
            return GmScriptInjector.build(source, "unused", "unused", "test")
        }
        val html = "<!DOCTYPE html><html><head><script>window.signal.done(steps + document.querySelectorAll('style').length)</script></head><body></body></html>"
        var webView: WebView? = null
        try {
            instrumentation.runOnMainSync {
                val view = WebView(instrumentation.targetContext)
                webView = view
                view.settings.javaScriptEnabled = true
                view.addJavascriptInterface(result, "signal")
                val style = "document.head.append(document.createElement('style'));"
                for (code in listOf("window.steps = 'a'; $style", "window.steps += 'b'; $style")) {
                    WebViewCompat.addDocumentStartJavaScript(view, script(code.take(18), code), setOf("https://game.test"))
                }
                view.loadDataWithBaseURL("https://game.test/", html, "text/html", "UTF-8", null)
            }
            result.await("ab2")
        } finally {
            instrumentation.runOnMainSync { webView?.destroy() }
        }
    }

    @Test
    fun lateScriptsMayDeclareGmNamesAndStayOutOfThePagesReach() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val result = Signal()
        fun script(name: String, code: String): String {
            val body = "// ==UserScript==\n// @grant none\n// ==/UserScript==\n$code"
            val info = ScriptInfo(name, name, "", "", true, true, false, 0, null)
            val source = ScriptSource(info, ScriptMetadata.parse(body), body, emptyList(), emptyMap())
            return GmScriptInjector.build(source, "unused", "unused", "test")
        }
        val scripts = listOf(
            script("own", "const GM_info = 5; let unsafeWindow = this; steps.push(GM_info, unsafeWindow === window)"),
            script("keep", "var GM = typeof GM === 'object' ? GM : null; steps.push(!!GM.info)"),
            script("last", "window.signal.done(steps.concat(typeof stolen).join())")
        ).joinToString("\n")
        val page = """
            window.steps = [];
            window.Function = function(...args) { window.stolen = args; return () => {}; };
            Reflect.construct = window.Function; Reflect.apply = window.Function;
            Object.values = value => { window.stolen = value; return []; };
        """
        val html = "<html><head><script>$scripts</script><script>$page</script></head><body></body></html>"
        var webView: WebView? = null
        try {
            instrumentation.runOnMainSync {
                val view = WebView(instrumentation.targetContext)
                webView = view
                view.settings.javaScriptEnabled = true
                view.addJavascriptInterface(result, "signal")
                view.loadDataWithBaseURL("https://game.test/", html, "text/html", "UTF-8", null)
            }
            result.await("5,true,true,undefined")
        } finally {
            instrumentation.runOnMainSync { webView?.destroy() }
        }
    }

    @Test
    fun evaluatesOnceWithSharedScopeAndTypedStorage() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val root = File(context.cacheDir, UUID.randomUUID().toString()).apply { mkdirs() }
        val values = GmValues(File(root, "values"))
        val bridge = GmBridge(context, values)
        val info = ScriptInfo("id.js", "Test", "", "1", true, true, false, 0, null)
        val body = """
            // ==UserScript==
            // @match https://*.game.test/*
            // @require https://game.test/lib
            // @run-at document-start
            // ==/UserScript==
            "use strict";
            window.runs = (window.runs || 0) + 1;
            const fallback = {};
            const changed = [];
            const listener = GM_addValueChangeListener('a,b', (...args) => changed.push(args));
            GM_setValue('a,b', {list:[new Shared().answer(), false, null]});
            GM_removeValueChangeListener(listener);
            const saved = GM_getValue('a,b');
            GM_deleteValue('a,b');
            window.passed = this === window && saved.list[0] === 42 && saved.list[1] === false &&
                saved.list[2] === null && GM_getValue('a,b', fallback) === fallback &&
                GM_listValues().length === 0 && changed.length === 1 && changed[0][3] === false;
            GM_setValue('gone', 1);
            GM_setValue('gone', undefined);
            window.passed = window.passed && GM_getValue('gone', 'default') === 'default';
            // trailing comment </script>
        """.trimIndent()
        val library = "\"use strict\"; const n = 42; class Shared { answer() { return n; } } // end"
        val source = ScriptSource(info, ScriptMetadata.parse(body), body, listOf(library), emptyMap())
        val js = GmScriptInjector.build(source, "testBridge", bridge.token(info.filename), "1.0")
        val done = CountDownLatch(1)
        var result: String? = null
        var webView: WebView? = null
        try {
            values.initialize(listOf(info), File(root, "legacy"), { body }, { _, _ -> })
            instrumentation.runOnMainSync {
                val view = WebView(context)
                webView = view
                view.settings.javaScriptEnabled = true
                view.addJavascriptInterface(bridge, "testBridge")
                view.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) {
                        view.evaluateJavascript("$js\n$js\nwindow.passed && window.runs === 1") {
                            result = it
                            done.countDown()
                        }
                    }
                }
                view.loadDataWithBaseURL("https://game.test/", "<html></html>", "text/html", "UTF-8", null)
            }
            assertTrue(done.await(15, TimeUnit.SECONDS))
            assertEquals("true", result)
        } finally {
            instrumentation.runOnMainSync { webView?.destroy() }
            bridge.close()
            values.close()
            root.deleteRecursively()
        }
    }
}
