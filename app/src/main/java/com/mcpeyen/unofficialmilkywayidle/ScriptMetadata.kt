package com.mcpeyen.unofficialmilkywayidle

import java.net.URI

internal object ScriptUrls {
    private val page = Regex("""^/((?:[\w-]+/)?scripts/\d+(?:-[^/]+)?)(?:/code)?/?$""", RegexOption.IGNORE_CASE)

    fun http(value: String): URI? {
        val uri = runCatching { URI(value.trim()) }.getOrNull() ?: return null
        return uri.takeIf {
            (it.scheme.equals("https", true) || it.scheme.equals("http", true)) &&
                !it.host.isNullOrBlank() && it.port <= 65535 && it.rawUserInfo == null
        }
    }

    fun normalize(value: String): String? {
        val input = value.trim()
        val uri = http(when {
            input.startsWith("//") -> "https:$input"
            Regex("""^[a-zA-Z][\w+.-]*:""").containsMatchIn(input) -> input
            "://" !in input -> "https://$input"
            else -> input
        }) ?: return null
        val host = uri.host.lowercase().removePrefix("www.")
        if (host == "greasyfork.org" || host == "sleazyfork.org") {
            val path = page.matchEntire(uri.rawPath)?.groupValues?.get(1)
            if (path != null) return "https://$host/$path/code/script.user.js"
            return "https://" + uri.rawSchemeSpecificPart.removePrefix("//")
        }
        return uri.toString()
    }

    fun secure(value: String): String? =
        http(value)?.takeIf { it.scheme.equals("https", true) }?.toString()
}

internal class ScriptMetadata private constructor(
    val header: String,
    private val fields: Map<String, List<String>>,
) {
    val raw get() = header.isEmpty()
    val name get() = first("name").ifEmpty {
        fields.entries.firstOrNull { it.key.startsWith("name:") }?.value?.firstOrNull().orEmpty()
    }
    val version get() = first("version")
    val namespace get() = first("namespace")
    val runAt get() = first("run-at").ifEmpty { "document-end" }
    val unwrap get() = raw || "unwrap" in fields
    val noFrames get() = "noframes" in fields
    val updateUrl get() = ScriptUrls.secure(first("updateurl"))
    val downloadUrl get() = ScriptUrls.secure(first("downloadurl"))
    val requires get() = all("require")
    val resources: Map<String, String> by lazy {
        all("resource").associate {
            val parts = it.split(Regex("""\s+"""), limit = 2)
            parts.first() to parts.getOrNull(1).orEmpty()
        }
    }

    fun first(key: String) = all(key).firstOrNull().orEmpty()
    fun all(key: String) = fields[key].orEmpty()

    fun dependencies(base: String): Map<String, String> =
        (requires + resources.values).associateWith { value ->
            val url = runCatching {
                if (base.isBlank()) value else URI(base).resolve(value).toString()
            }.getOrNull()
            if (value.isBlank() || url == null || ScriptUrls.http(url) == null) {
                throw ScriptFailure(ScriptResult.Reason.DEPENDENCY, "Invalid dependency URL $value")
            }
            url
        }

    val positives get() = all("match").map(ScriptPatterns::match) + all("include").map(ScriptPatterns::glob)
    val negatives get() = all("exclude-match").map(ScriptPatterns::match) + all("exclude").map(ScriptPatterns::glob)

    companion object {
        private val start = Regex("""(?m)^[\t ]*//[ \t]*==UserScript==""")
        private val end = Regex("""(?m)^[\t ]*//[ \t]*==/UserScript==[ \t]*\r?$""")
        private val field = Regex("""^\s*//\s*@(\S+)(?:\s+(.*))?$""")
        private val html = Regex("""^(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\b|[a-z][\w:-]*\b|\?xml)""", RegexOption.IGNORE_CASE)

        fun validate(source: String, mime: String? = null) {
            val text = source.trimStart { it.isWhitespace() || it == '\uFEFF' }
            if (text.isEmpty() || html.containsMatchIn(text) ||
                mime?.substringBefore(';')?.trim().equals("text/html", true)) {
                throw ScriptFailure(ScriptResult.Reason.NOT_A_SCRIPT, "Expected JavaScript, received empty content or HTML")
            }
        }

        fun parse(source: String): ScriptMetadata {
            val text = source.removePrefix("\uFEFF")
            val begin = start.find(text) ?: return ScriptMetadata("", emptyMap())
            val finish = end.find(text, begin.range.last + 1)
                ?: throw ScriptFailure(ScriptResult.Reason.NOT_A_SCRIPT, "Unterminated userscript header")
            val header = text.substring(begin.range.first, finish.range.last + 1)
            val fields = linkedMapOf<String, MutableList<String>>()
            for (line in header.lineSequence()) {
                val (_, key, value) = field.matchEntire(line)?.groupValues ?: continue
                fields.getOrPut(key.lowercase()) { mutableListOf() }.add(value.trim())
            }
            return ScriptMetadata(header, fields)
        }
    }
}

internal class ScriptFailure(val reason: ScriptResult.Reason, message: String) : Exception(message)

// Produce the same expressions for the WebView and JVM tests.
internal object ScriptPatterns {
    private fun escape(value: String) = buildString {
        for (c in value) {
            if (c in """\.^$|?+()[]{}""") append('\\')
            if (c == '*') append(".*") else append(c)
        }
    }

    fun glob(value: String): String =
        if (value.length >= 2 && value.startsWith('/') && value.endsWith('/')) value.drop(1).dropLast(1)
        else "^" + escape(value) + "$"

    fun match(value: String): String {
        if (value == "<all_urls>" || value == "*") return """^(?:https?|file|ftp)://"""
        val parts = Regex("""^(\*|https?|file|ftp)://([^/]*)(/.*)?$""").matchEntire(value)
            ?: return "(?!)"
        val (_, scheme, host, path) = parts.groupValues
        val protocol = if (scheme == "*") "https?" else scheme
        val domain = when {
            host == "*" -> "[^/?#]+"
            host.startsWith("*.") -> """(?:[^./:?#]+\.)*""" + escape(host.drop(2).lowercase())
            '*' in host -> return "(?!)"
            else -> escape(host.lowercase())
        }
        return "^$protocol://$domain" + """(?::\d+)?""" + escape(path.ifEmpty { "/*" }) + "(?:#.*)?$"
    }
}
