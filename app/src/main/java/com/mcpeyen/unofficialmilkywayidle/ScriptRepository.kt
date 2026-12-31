package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.webkit.WebView
import kotlinx.coroutines.flow.StateFlow

data class ScriptInfo(
    /** Stable identity: never changes when a script is renamed, edited or updated */
    val filename: String,
    val name: String,
    val url: String,
    val version: String,
    val isEnabled: Boolean,
    /** Written or pasted by the user, so there is nothing to update from */
    val isCustom: Boolean,
    /** Ships inside the APK and takes later versions from [url]. Can be switched off but not removed. */
    val isBundled: Boolean,
    val lastUpdated: Long,
    /** Why the last update or load failed, or null when healthy */
    val lastError: String?,
)

sealed interface ScriptResult {
    /** [changed] is false when an update found the same content that was already installed */
    data class Ok(val script: ScriptInfo, val changed: Boolean) : ScriptResult

    /** Whatever was installed before is still installed and still works */
    data class Failed(val reason: Reason, val detail: String) : ScriptResult

    enum class Reason { OFFLINE, HTTP_ERROR, NOT_A_SCRIPT, DEPENDENCY, STORAGE }
}

/** Handed back by [ScriptRepository.remove] so the removal can be undone, saved values included */
class RemovedScript(val info: ScriptInfo, val content: String, val position: Int)

/** The one place scripts are read and changed. Every write is atomic and serialised. */
interface ScriptRepository {
    /** Goes up whenever what would run in the page changes: compare to know if a reload is due */
    val revision: StateFlow<Int>
    val runErrors: StateFlow<Map<String, String>>

    suspend fun all(): List<ScriptInfo>
    suspend fun content(filename: String): String?

    /** [name] null takes the name from the script's own header */
    suspend fun addFromUrl(url: String, name: String? = null, enabled: Boolean = true): ScriptResult
    suspend fun addCustom(name: String?, content: String, enabled: Boolean = true): ScriptResult
    suspend fun replaceWithUrl(filename: String, name: String, url: String): ScriptResult
    suspend fun replaceWithContent(filename: String, name: String, content: String): ScriptResult

    suspend fun setEnabled(filename: String, enabled: Boolean)
    suspend fun reorder(filenames: List<String>)
    suspend fun remove(filename: String): RemovedScript?
    suspend fun restore(removed: RemovedScript)

    suspend fun update(filename: String): ScriptResult
    /** Unless [force], only scripts not checked in the last 12 hours. Also fetches libraries that enabled scripts lack. */
    suspend fun updateAll(force: Boolean): Map<String, ScriptResult>

    companion object {
        fun get(context: Context): ScriptRepository = UserScriptManager.get(context)
    }
}

/** One enabled script, ready to register. [origins] is empty when it is not tied to particular https sites. */
class PageScript(val source: String, val origins: Set<String>)

/** Turns enabled scripts into JavaScript for one WebView. */
interface ScriptEngine {
    /** Runs on the main thread. A null handler uses the system browser. */
    var onOpenTab: ((String) -> Unit)?

    /** True when an enabled script asks for this page by name. One that runs on every page does not count. */
    suspend fun matches(url: String): Boolean

    /** Installs the GM_* bridge. Call before the first load. */
    fun attach(webView: WebView)

    /** Stops callbacks into the WebView and cancels its requests. Call before destroying it. */
    fun detach()

    /**
     * One self-contained source per enabled script, in the user's order, for registration at document start.
     * Each checks @match/@include/@exclude against the live location, waits for its own @run-at, and runs once
     * per document. Reads only what is already on disk, so it never waits for the network.
     */
    suspend fun documentStartScripts(): List<PageScript>

    companion object {
        fun create(context: Context): ScriptEngine = GmScriptEngine(context.applicationContext)
    }
}
