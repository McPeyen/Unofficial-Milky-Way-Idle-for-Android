package com.mcpeyen.unofficialmilkywayidle

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class GmScriptEngine(context: Context) : ScriptEngine {
    private val app = context.applicationContext
    private val manager = UserScriptManager.get(app)
    private val bridgeName = "mwi_" + UUID.randomUUID().toString().replace("-", "")
    private var view: WebView? = null
    @Volatile private var bridge = GmBridge(app, manager.values)

    override fun attach(webView: WebView) {
        if (view === webView) return
        if (view != null) detach()
        view = webView
        webView.addJavascriptInterface(bridge, bridgeName)
    }

    override fun detach() {
        bridge.close()
        view?.removeJavascriptInterface(bridgeName)
        view = null
        bridge = GmBridge(app, manager.values)
    }

    override suspend fun documentStartScripts(): List<String> = withContext(Dispatchers.IO) {
        val session = bridge
        manager.sources().mapNotNull { source ->
            try {
                GmScriptInjector.build(
                    source, bridgeName, session.token(source.info.filename), BuildConfig.VERSION_NAME
                )
            } catch (e: Exception) {
                Log.e("GmScriptEngine", "Cannot prepare " + source.info.name, e)
                null
            }
        }
    }
}

internal class GmBridge(private val app: Context, private val values: GmValues) {
    private val main = Handler(Looper.getMainLooper())
    private val requests = GmRequests()
    private val tokens = ConcurrentHashMap<String, String>()
    @Volatile private var closed = false

    @Synchronized
    fun token(filename: String): String {
        tokens.entries.firstOrNull { it.value == filename }?.let { return it.key }
        return UUID.randomUUID().toString().also { if (!closed) tokens[it] = filename }
    }

    @Synchronized
    fun close() {
        closed = true
        tokens.clear()
        requests.close()
    }

    private inline fun <T> authorized(token: String?, operation: (String) -> T): T? {
        if (token == null || closed) return null
        val filename = tokens[token] ?: return null
        return try {
            operation(filename)
        } catch (e: Exception) {
            Log.w("GmBridge", "Bridge operation failed", e)
            null
        }
    }

    @JavascriptInterface
    fun getValue(token: String?, key: String?): String? =
        authorized(token) { if (key == null) null else values.get(it, key) }

    @JavascriptInterface
    fun setValue(token: String?, key: String?, json: String?): Boolean =
        authorized(token) {
            if (key == null || json == null) return@authorized false
            values.put(it, key, json)
            true
        } ?: false

    @JavascriptInterface
    fun deleteValue(token: String?, key: String?): Boolean =
        authorized(token) {
            if (key == null) return@authorized false
            values.delete(it, key)
            true
        } ?: false

    @JavascriptInterface
    fun listValues(token: String?): String =
        authorized(token) { JSONArray(values.keys(it)).toString() } ?: "[]"

    @JavascriptInterface
    fun setClipboard(token: String?, text: String?) {
        authorized(token) {
            if (text == null) return@authorized
            onMain {
                app.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("GM", text))
            }
        }
    }

    @JavascriptInterface
    fun openInTab(token: String?, url: String?) {
        authorized(token) {
            val uri = url?.let { ScriptUrls.http(it) } ?: return@authorized
            onMain {
                app.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri.toString())).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            }
        }
    }

    private fun onMain(action: () -> Unit) {
        main.post {
            if (!closed) runCatching(action).onFailure { Log.w("GmBridge", "Action failed", it) }
        }
    }

    @JavascriptInterface
    fun request(token: String?, id: String?, json: String?): Boolean =
        authorized(token) {
            token != null && id != null && json != null && requests.start(token, id, JSONObject(json))
        } ?: false

    @JavascriptInterface
    fun poll(token: String?, id: String?): String? {
        val event = authorized(token) { if (token == null || id == null) null else requests.poll(token, id) }
        return if (closed) "detached" else event
    }

    @JavascriptInterface
    fun abort(token: String?, id: String?) {
        authorized(token) {
            if (token == null || id == null) return@authorized
            requests.abort(token, id)
        }
    }
}
