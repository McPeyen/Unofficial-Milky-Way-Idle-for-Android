package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.net.Uri

/** The app's own in-page code: assets/mods joined into one document-start script. Works with every userscript off. */
object PageMods {
    private val FILES = listOf("core.js", "theme.js", "notify.js", "layout.js", "celebrate.js", "menu.js")

    fun source(context: Context, settings: AppSettings, notifications: String): String {
        val body = FILES.joinToString("\n") { name ->
            context.assets.open("mods/$name").bufferedReader().use { it.readText() }
        }
        val config = settings.toPageConfig().put("notifications", notifications)
        return "(function(){'use strict';if(window.top!==window||window.__mwiApp)return;" +
            "const config=$config;\n$body\n})();"
    }
}

object GameSite {
    const val HOME = "https://www.milkywayidle.com/"
    private val DOMAINS = listOf("milkywayidle.com", "milkywayidlecn.com")

    /** Where page modules and userscripts may run, in the form androidx.webkit expects */
    val ORIGINS: Set<String> = DOMAINS.flatMap { listOf("https://$it", "https://*.$it") }.toSet()

    /** The game itself. Its wiki shares the domain but belongs in a browser. */
    fun isGame(uri: Uri?): Boolean {
        val host = uri?.host?.lowercase() ?: return false
        if (uri.scheme != "https" || host.startsWith("wiki.")) return false
        return DOMAINS.any { host == it || host.endsWith(".$it") }
    }
}
