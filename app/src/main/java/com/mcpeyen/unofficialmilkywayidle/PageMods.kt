package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.net.Uri
import org.json.JSONException
import org.json.JSONObject

/** The app's own in-page code: assets/mods joined into one document-start script. Works with every userscript off. */
object PageMods {
    private val FILES = listOf(
        "core.js", "frame.js", "theme.js", "layout.js", "header.js", "chat.js", "dialogs.js", "theatre.js", "motion.js",
        "celebrate.js", "feel.js", "view.js", "queue.js", "float.js", "characters.js", "menu.js", "settings.js", "save.js",
    )

    fun source(context: Context, config: JSONObject): String {
        val body = FILES.joinToString("\n") { read(context, it) }
        return "(function(){'use strict';if(window.top!==window||window.__mwiApp)return;" +
            "const config=$config;\n$body\n})();"
    }

    /** For other sites: only lets them save files */
    fun saving(context: Context): String = "(function(){'use strict';if(window.top!==window)return;\n${read(context, "save.js")}\n})();"

    private fun read(context: Context, name: String) = context.assets.open("mods/$name").bufferedReader().use { it.readText() }
}

// Android's JSONTokener recurses before we can check the message fields.
internal fun parsePageMessage(raw: String): JSONObject? {
    var depth = 0
    var i = 0
    while (i < raw.length) {
        when (raw[i++]) {
            '[', '{' -> if (++depth > 32) return null
            ']', '}' -> if (--depth < 0) return null
            '/', '#', '\'' -> return null // no comments or single-quoted strings on the bridge
            '"' -> {
                if (i > 1 && raw[i - 2] !in "{[:, \t\r\n") return null
                // Skip a whole Base64 export in one search. An odd run of slashes escapes the quote.
                do {
                    val quote = raw.indexOf('"', i)
                    if (quote < 0) return null
                    var start = quote
                    while (start > i && raw[start - 1] == '\\') start--
                    i = quote + 1
                } while ((quote - start) % 2 != 0)
            }
        }
    }
    if (depth != 0) return null
    return try { JSONObject(raw) } catch (_: JSONException) { null }
}

/** Where the page is on its way to. Until it has got there, its address is still that of the page that is leaving. */
internal class Journey {
    var to: String? = null
        private set
    private var isOff = false

    fun leaveFor(address: String) { to = address; isOff = false }

    /** The scripts are ready and the page is asked for. What is heard before that is still about the journey before. */
    fun setOff() { isOff = true }

    /** A new page has begun, and the server may have sent it somewhere else than asked */
    fun started(address: String?) { if (to != null && isOff && address != null) to = address }

    /** False while it is only the page that is leaving that moves about */
    fun hasArrived(address: String?): Boolean {
        if (to != null && (!isOff || address != to)) return false
        to = null
        return true
    }
}

object GameSite {
    const val HOME = "https://www.milkywayidle.com/"
    /** The game itself. Its wiki shares the domain but belongs in a browser. */
    private val HOSTS = listOf("milkywayidle.com", "milkywayidlecn.com").flatMap { listOf(it, "www.$it", "test.$it") }

    /** Where page modules and userscripts may run, in the form androidx.webkit expects */
    val ORIGINS: Set<String> = HOSTS.map { "https://$it" }.toSet()

    private val ADDRESS = Regex("""(https://[a-z.]+)/game\?characterId=([1-9][0-9]{0,15})""") // \d would let the digits of other scripts through

    /** The game with one character */
    fun address(origin: String, character: Long) = "$origin/game?characterId=$character"

    /** The same, put together anew from what somebody else calls one. Null for anything that is not exactly that. */
    fun addressOf(raw: String?): String? {
        val (origin, id) = ADDRESS.matchEntire(raw ?: return null)?.destructured ?: return null
        val character = id.toLongOrNull()?.takeIf { it <= CharacterMessage.MOST_ID } ?: return null
        return if (origin in ORIGINS) address(origin, character) else null
    }

    fun isGame(uri: Uri?): Boolean {
        return uri?.scheme == "https" && uri.host?.lowercase() in HOSTS
    }
}
