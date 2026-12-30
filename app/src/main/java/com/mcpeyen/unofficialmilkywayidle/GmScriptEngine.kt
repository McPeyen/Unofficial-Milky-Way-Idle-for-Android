package com.mcpeyen.unofficialmilkywayidle

import android.app.DownloadManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.WebView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.SoftReference
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class GmScriptEngine internal constructor(context: Context, private val manager: UserScriptManager) : ScriptEngine {
    constructor(context: Context) : this(context, UserScriptManager.get(context))

    private val app = context.applicationContext
    override var onOpenTab: ((String) -> Unit)? = null
    private val preparation = Mutex()
    private val bridgeName = "mwi_" + UUID.randomUUID().toString().replace("-", "")
    private var view: WebView? = null
    @Volatile private var bridge = newBridge()

    private fun newBridge() = GmBridge(app, manager.values, manager::report) { onOpenTab }

    override suspend fun matches(url: String) = manager.metadata().any { it.names(url) }

    override fun attach(webView: WebView) {
        if (view === webView) return
        if (view != null) detach()
        view = webView
        bridge.attach(webView)
        webView.addJavascriptInterface(bridge, bridgeName)
    }

    override fun detach() {
        bridge.close()
        view?.removeJavascriptInterface(bridgeName)
        view = null
        bridge = newBridge()
    }

    override suspend fun documentStartScripts(): List<PageScript> = withContext(Dispatchers.IO) {
        preparation.withLock {
            val session = bridge
            val revision = manager.revision.value
            if (session.revision == revision) session.cached?.get()?.let { return@withLock it }
            val result = manager.mapSources { source ->
                val code = GmScriptInjector.build(
                    source, bridgeName, session.token(source.info.filename, source.metadata), BuildConfig.VERSION_NAME,
                    session.errorToken(source.info.filename)
                )
                PageScript(code, source.metadata.origins())
            }
            session.revision = revision
            session.cached = SoftReference(result)
            result
        }
    }
}

internal class GmBridge(
    private val app: Context,
    private val values: GmValues,
    private val report: (String, String?) -> Unit = { _, _ -> },
    private val tabHandler: () -> ((String) -> Unit)? = { null },
) {
    var revision = -1
    var cached: SoftReference<List<PageScript>>? = null
    private val main = Handler(Looper.getMainLooper())
    private val requests = GmRequests()
    /** What a token stands for. A running script keeps what it was started with, also after an update. */
    private class Caller(val filename: String, val metadata: ScriptMetadata?)
    private val callers = ConcurrentHashMap<String, Caller>()
    private val reporters = ConcurrentHashMap<String, String>()
    @Volatile private var closed = false
    private var view: WebView? = null

    private class Subscription {
        val hook = "mwi_" + UUID.randomUUID()
        val keys = ConcurrentHashMap.newKeySet<String>()
        val pending = ConcurrentHashMap<String, List<GmValues.Change>>()
    }
    private val subscriptions = ConcurrentHashMap<String, Subscription>()

    fun attach(webView: WebView) {
        view = webView
        requests.userAgent = webView.settings.userAgentString
        values.attach(this, ::notifyChanges)
    }

    private fun notifyChanges(filename: String, changes: List<GmValues.Change>) {
        val sub = subscriptions[filename] ?: return
        val relevant = changes.filter { it.key in sub.keys }
        if (relevant.isEmpty()) return
        val id = UUID.randomUUID().toString()
        sub.pending[id] = relevant
        // The page sees only a wakeup. Payloads can be pulled once by the original script.
        onMain {
            if (subscriptions[filename] === sub) {
                view?.evaluateJavascript("window['${sub.hook}'] && window['${sub.hook}']('$id')") {
                    sub.pending.remove(id)
                }
            }
        }
    }

    @JavascriptInterface
    fun begin(token: String?): String? = authorized(token) { filename ->
        for ((other, caller) in callers) if (caller.filename == filename) requests.abortAll(other)
        val sub = Subscription()
        subscriptions[filename] = sub
        sub.hook
    }

    @JavascriptInterface
    fun watch(token: String?, key: String?, enable: Boolean) {
        authorized(token) {
            val sub = subscriptions[it] ?: return@authorized
            if (key != null) {
                if (enable) sub.keys.add(key) else sub.keys.remove(key)
            }
        }
    }

    @JavascriptInterface
    fun take(token: String?, id: String?): String? = authorized(token) {
        if (id == null) null else subscriptions[it]?.pending?.remove(id)?.let(::encode)
    }

    private fun encode(changes: List<GmValues.Change>): String {
        val result = JSONArray()
        for (change in changes) result.put(JSONArray().put(change.key).put(change.old).put(change.new))
        return result.toString()
    }

    @Synchronized
    fun errorToken(filename: String): String {
        reporters.entries.firstOrNull { it.value == filename }?.let { return it.key }
        return UUID.randomUUID().toString().also { if (!closed) reporters[it] = filename }
    }

    @JavascriptInterface
    fun runError(token: String?, message: String?) {
        if (!closed && token != null) reporters[token]?.let { report(it, message?.take(300)) }
    }

    @Synchronized
    fun token(filename: String, metadata: ScriptMetadata? = null): String {
        callers.entries.firstOrNull { (_, caller) ->
            caller.filename == filename &&
                (metadata == null || caller.metadata?.reachesTheSameSitesAs(metadata) == true)
        }?.let { return it.key }
        return UUID.randomUUID().toString().also { if (!closed) callers[it] = Caller(filename, metadata) }
    }

    @Synchronized
    fun close() {
        closed = true
        values.detach(this)
        view = null
        cached = null
        subscriptions.clear()
        reporters.clear()
        callers.clear()
        requests.close()
    }

    private inline fun <T> authorized(token: String?, operation: (String) -> T): T? {
        if (token == null || closed) return null
        val caller = callers[token] ?: return null
        return try {
            operation(caller.filename)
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
            values.change(this, it, mapOf(key to json))
            true
        } ?: false

    @JavascriptInterface
    fun deleteValue(token: String?, key: String?): Boolean =
        authorized(token) {
            if (key == null) return@authorized false
            values.change(this, it, mapOf(key to null))
            true
        } ?: false

    @JavascriptInterface
    fun listValues(token: String?): String =
        authorized(token) { JSONArray(values.keys(it)).toString() } ?: "[]"

    @JavascriptInterface
    fun getValues(token: String?, keys: String?): String? = authorized(token) { filename ->
        val names = keys?.takeUnless { it == "null" }?.let { JSONArray(it) }
        JSONObject(values.read(filename, names?.let { List(it.length(), it::getString) })).toString()
    }

    @JavascriptInterface
    fun changeValues(token: String?, json: String?, watched: Boolean): String? = authorized(token) { filename ->
        if (json == null) return@authorized null
        val updates = JSONObject(json)
        val batch = updates.keys().asSequence().associateWith {
            if (updates.isNull(it)) null else updates.getString(it)
        }
        val changes = values.change(this, filename, batch)
        if (watched) encode(changes) else "[]"
    }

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
                val handler = tabHandler()
                if (handler != null) return@onMain handler(uri.toString())
                app.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri.toString())).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                })
            }
        }
    }

    @JavascriptInterface
    fun download(token: String?, url: String?, name: String?): Boolean = authorized(token) {
        val uri = url?.let { ScriptUrls.http(it) } ?: return@authorized false
        val filename = name.orEmpty().substringAfterLast('/').substringAfterLast('\\')
            .takeUnless { it.isBlank() || it == "." || it == ".." } ?: URLUtil.guessFileName(url, null, null)
        val request = DownloadManager.Request(Uri.parse(uri.toString())).setTitle(filename)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        if (Build.VERSION.SDK_INT >= 29) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename)
        else request.setDestinationInExternalFilesDir(app, Environment.DIRECTORY_DOWNLOADS, filename)
        if (mayUseLogin(token, uri.host)) {
            CookieManager.getInstance().getCookie(url)?.let { cookie -> request.addRequestHeader("Cookie", cookie) }
        }
        requests.userAgent?.let { request.addRequestHeader("User-Agent", it) }
        checkNotNull(app.getSystemService(DownloadManager::class.java)).enqueue(request) >= 0
    } ?: false

    private fun onMain(action: () -> Unit) {
        main.post {
            if (!closed) runCatching(action).onFailure { Log.w("GmBridge", "Action failed", it) }
        }
    }

    @JavascriptInterface
    fun request(token: String?, id: String?, json: String?): Boolean =
        authorized(token) {
            token != null && id != null && json != null &&
                requests.start(token, id, JSONObject(json)) { host -> mayUseLogin(token, host) }
        } ?: false

    /** Any script may ask any site, but only as the signed-in user where its header names that site */
    private fun mayUseLogin(token: String?, host: String) = token != null && callers[token]?.metadata?.declares(host) == true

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
