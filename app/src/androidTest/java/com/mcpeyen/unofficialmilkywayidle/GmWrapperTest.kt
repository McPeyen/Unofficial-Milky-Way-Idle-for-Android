package com.mcpeyen.unofficialmilkywayidle

import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class GmWrapperTest {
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
