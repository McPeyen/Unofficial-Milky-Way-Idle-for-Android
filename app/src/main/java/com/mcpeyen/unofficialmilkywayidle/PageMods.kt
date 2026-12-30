package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.net.Uri
import org.json.JSONException
import org.json.JSONObject

/** The app's own in-page code: assets/mods joined into one document-start script. Works with every userscript off. */
object PageMods {
    private val FILES = listOf(
        "core.js", "frame.js", "theme.js", "notify.js", "layout.js", "header.js", "chat.js", "dialogs.js", "theatre.js", "motion.js",
        "celebrate.js", "feel.js", "view.js", "queue.js", "float.js", "menu.js", "save.js",
    )

    fun source(context: Context, settings: AppSettings, notifications: String): String {
        val body = FILES.joinToString("\n") { read(context, it) }
        val config = settings.toPageConfig().put("notifications", notifications)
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

object GameSite {
    const val HOME = "https://www.milkywayidle.com/"
    /** The game itself. Its wiki shares the domain but belongs in a browser. */
    private val HOSTS = listOf("milkywayidle.com", "milkywayidlecn.com").flatMap { listOf(it, "www.$it", "test.$it") }

    /** Where page modules and userscripts may run, in the form androidx.webkit expects */
    val ORIGINS: Set<String> = HOSTS.map { "https://$it" }.toSet()

    fun isGame(uri: Uri?): Boolean {
        return uri?.scheme == "https" && uri.host?.lowercase() in HOSTS
    }
}
