package com.mcpeyen.unofficialmilkywayidle

import java.math.BigInteger
import java.net.URI

internal object ScriptUrls {
    private val unusual = Regex("""[\s{}|\\^`<>"]|%(?![0-9a-fA-F]{2})""")
    private fun encoded(match: MatchResult) = "%%%02X".format(match.value.first().code)

    private val page = Regex("""^/((?:[\w-]+/)?scripts/\d+(?:-[^/]+)?)(?:/code)?/?$""", RegexOption.IGNORE_CASE)

    fun http(value: String): URI? {
        val text = value.trim()
        // Browsers put up with characters that java.net.URI refuses
        val uri = runCatching { URI(text) }.recoverCatching { URI(unusual.replace(text, ::encoded)) }.getOrNull() ?: return null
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

    /** The part of a Greasy Fork address that stays the same whatever the script is called and wherever it is served from */
    fun greasyForkNumber(value: String): String? =
        http(value)?.takeIf { it.host.lowercase().endsWith("greasyfork.org") }
            ?.let { Regex("""/scripts/(\d+)""").find(it.rawPath)?.groupValues?.get(1) }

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
    val runAt get() = first("run-at").ifEmpty { "document-idle" }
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
                val path = value.substringBefore('#')
                require(path.isNotBlank())
                if (base.isBlank()) path else URI(base).resolve(path).toString()
            }.getOrNull()
            if (value.isBlank() || url == null || ScriptUrls.http(url) == null) {
                throw ScriptFailure(ScriptResult.Reason.DEPENDENCY, "Invalid dependency URL $value")
            }
            url
        }

    val positives by lazy { all("match").map(ScriptPatterns::match) + all("include").map(ScriptPatterns::glob) }
    val negatives by lazy { all("exclude-match").map(ScriptPatterns::match) + all("exclude").map(ScriptPatterns::glob) }

    fun origins() = (all("match") + all("include")).flatMapTo(linkedSetOf(), ScriptPatterns::origins)

    private val declared by lazy {
        val connects = all("connect").map { it.trim().lowercase().removePrefix("*.") }.filter { it.isNotEmpty() && it != "*" }
        val pages = origins().map { it.substringAfter("://").removePrefix("*.").substringBefore(':') }
        val game = listOf("www.milkywayidle.com", "www.milkywayidlecn.com").filter { matches("https://$it/") }
        (connects + pages + game).toSet()
    }

    fun reachesTheSameSitesAs(other: ScriptMetadata) = declared == other.declared

    /** True for the sites in @connect and the ones it runs on by name, with everything below them */
    fun declares(host: String): Boolean = host.lowercase().let { name -> declared.any { name == it || name.endsWith(".$it") } }

    private val named by lazy {
        fun specific(key: String) = all(key).filter { ScriptPatterns.origins(it).isNotEmpty() }
        specific("match").map(ScriptPatterns::match) + specific("include").map(ScriptPatterns::glob)
    }

    /** True for a page the script asks for by name, false for one it only reaches because it runs everywhere */
    fun names(url: String): Boolean = matches(url) && normalized(url).let { href -> named.any { test(it, href) } }

    fun matches(url: String): Boolean {
        val href = normalized(url)
        return (positives.isEmpty() || positives.any { test(it, href) }) && negatives.none { test(it, href) }
    }

    private fun normalized(url: String): String =
        runCatching {
            val uri = URI(url)
            val host = uri.host ?: return@runCatching url
            val port = if (uri.port == -1 || uri.port == uri.toURL().defaultPort) "" else ":" + uri.port
            uri.scheme.lowercase() + "://" + host.lowercase() + port + uri.rawPath.ifEmpty { "/" } +
                (uri.rawQuery?.let { "?$it" } ?: "") + (uri.rawFragment?.let { "#$it" } ?: "")
        }.getOrDefault(url)

    private fun test(pattern: String, href: String) = runCatching {
        Regex(pattern).containsMatchIn(if ('#' in pattern) href else href.substringBefore('#'))
    }.getOrDefault(false)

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

    private val site = Regex("""^(?:(\*|http\*?|https|file|ftp):)?//([^/?#]*)(.*)$""", RegexOption.IGNORE_CASE)

    private fun split(value: String): MatchResult? {
        if (value.startsWith("//") || "://" in value) return site.matchEntire(value)
        if (value.startsWith('/') || '.' !in value.substringBefore('/')) return null
        return site.matchEntire("//$value")
    }

    fun glob(value: String) = pattern(value.trim(), true)
    fun match(value: String) = pattern(value.trim(), false)

    private fun pattern(value: String, include: Boolean): String {
        if (value == "<all_urls>" || value == "*") return """^(?:https?|file|ftp)://"""
        if (value.length >= 2 && value.startsWith('/') && !value.startsWith("//") && value.endsWith('/')) {
            return value.drop(1).dropLast(1)
        }
        val parts = split(value) ?: return "^" + escape(value) + "$"
        val (_, scheme, authority, path) = parts.groupValues
        val protocol = when (scheme.lowercase()) {
            "", "*", "http*" -> "https?"
            else -> scheme.lowercase()
        }
        val host = authority.lowercase()
        if (include && host == "*") return "^$protocol://.*" + escape(path) + "$"
        val wildcard = host.startsWith("*.")
        val suffix = host.removePrefix("*.")
        // Keep '#' literal only for patterns which explicitly target the fragment.
        var domain = escape(suffix).replace(".*", """[^/:?\x23]*""")
        if (include && suffix.endsWith(".tld")) {
            domain = domain.removeSuffix("""\.tld""") + """(?:\.[a-z]{2,}){1,2}"""
        }
        if (wildcard) domain = """(?:[^./:?\x23]+\.)*""" + domain
        val port = if (':' in host) "" else """(?::\d+)?"""
        val tail = if (path.startsWith('/')) escape(path) else "/.*" + escape(path)
        return "^$protocol://$domain$port$tail$"
    }

    fun origins(value: String): Set<String> {
        val parts = split(value.trim()) ?: return emptySet()
        val (_, scheme, authority) = parts.groupValues
        if (scheme.lowercase() !in setOf("", "*", "http*", "https")) return emptySet()
        val host = authority.substringBefore(':').lowercase()
        val port = authority.substringAfter(':', "")
        if (port.isNotEmpty() && port != "*" && port.toIntOrNull() !in 1..65535) return emptySet()
        val fixed = if ('*' in host) host.substringAfterLast('*').substringAfter('.', "") else host
        val labels = fixed.split('.')
        if (labels.size < 2 || labels.last() == "tld" || labels.last().all { it.isDigit() } ||
            labels.any { !it.matches(Regex("[a-z0-9](?:[a-z0-9-]*[a-z0-9])?")) }) return emptySet()
        if (labels.size == 2 && labels.last().length == 2 &&
            labels.first() in setOf("co", "com", "org", "net", "gov", "ac", "edu")) return emptySet()
        val target = fixed + if (port in setOf("", "*", "443")) "" else ":$port"
        return buildSet {
            if ('*' !in host || host == "*.$fixed") add("https://$target")
            if ('*' in host) add("https://*.$target")
        }
    }
}

internal object ScriptVersion {
    /** Only true when the numbers say so. Without a version, or with only another suffix, nobody can tell. */
    fun isOlder(version: String, than: String): Boolean {
        val left = numbers(version) ?: return false
        val right = numbers(than) ?: return false
        for (i in 0 until maxOf(left.size, right.size)) {
            val order = left.getOrElse(i) { BigInteger.ZERO }.compareTo(right.getOrElse(i) { BigInteger.ZERO })
            if (order != 0) return order < 0
        }
        return false
    }

    private fun numbers(version: String) =
        Regex("""^v?(\d+(?:\.\d+)*)""", RegexOption.IGNORE_CASE).find(version.trim())?.groupValues?.get(1)?.split('.')?.map(::BigInteger)
}
