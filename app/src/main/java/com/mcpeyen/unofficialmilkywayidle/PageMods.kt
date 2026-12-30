package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.net.Uri

/** The app's own in-page code: assets/mods joined into one document-start script. Works with every userscript off. */
object PageMods {
    private val FILES = listOf(
        "core.js", "frame.js", "theme.js", "notify.js", "layout.js", "header.js", "chat.js", "dialogs.js", "theatre.js", "motion.js",
        "celebrate.js", "feel.js", "queue.js", "float.js", "menu.js", "save.js",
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
