package com.mcpeyen.unofficialmilkywayidle

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.Base64

internal fun interface ScriptDownloader {
    fun download(url: String, destination: File): String?
}

internal object ScriptHttp : ScriptDownloader {
    override fun download(url: String, destination: File): String? {
        destination.outputStream().use { output ->
            var connection: HttpURLConnection? = null
            try {
                val http = URL(url).openConnection() as HttpURLConnection
                connection = http
                http.connectTimeout = 15000
                http.readTimeout = 15000
                http.useCaches = false
                val status = http.responseCode
                if (status !in 200..299 || status == 206) {
                    http.errorStream?.close()
                    throw ScriptFailure(ScriptResult.Reason.HTTP_ERROR, "HTTP $status")
                }
                val length = http.contentLengthLong
                http.inputStream.use { input ->
                    val buffer = ByteArray(16384)
                    var count = 0L
                    while (true) {
                        val size = input.read(buffer)
                        if (size < 0) break
                        count += size
                        if (count > 32L * 1024 * 1024) {
                            throw ScriptFailure(ScriptResult.Reason.HTTP_ERROR, "Download too large")
                        }
                        try {
                            output.write(buffer, 0, size)
                        } catch (e: IOException) {
                            throw ScriptFailure(ScriptResult.Reason.STORAGE, e.message ?: "Write failed")
                        }
                    }
                    if (length >= 0 && length != count) {
                        throw ScriptFailure(ScriptResult.Reason.HTTP_ERROR, "Incomplete download")
                    }
                }
                return http.contentType
            } catch (e: IOException) {
                throw ScriptFailure(ScriptResult.Reason.OFFLINE, e.message ?: "Network failure")
            } finally {
                connection?.disconnect()
            }
        }
    }
}

internal data class ScriptSource(
    val info: ScriptInfo,
    val metadata: ScriptMetadata,
    val content: String,
    val libraries: List<String>,
    val resources: Map<String, ByteArray>,
)

internal fun File.installAs(target: File) {
    Files.move(toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
}

internal fun digest(bytes: ByteArray): String =
    Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(bytes))

private val integrity = Regex("""^(sha-?(?:256|384|512|1)|md5)[-=](.*)$""", RegexOption.IGNORE_CASE)

private fun hashes(value: String) = value.substringAfter('#', "").split(',', ';')
    .mapNotNull { integrity.matchEntire(it.trim()) }

private fun verifies(bytes: ByteArray, checks: List<MatchResult>): Boolean = checks.all { check ->
    val (_, name, expected) = check.groupValues
    val algorithm = name.uppercase().replace("-", "").replace("SHA", "SHA-")
    val actual = MessageDigest.getInstance(algorithm).digest(bytes)
    if (expected.length == actual.size * 2) {
        expected.all { it.digitToIntOrNull(16) != null } && actual.indices.all { i ->
            expected.substring(i * 2, i * 2 + 2).toIntOrNull(16) == (actual[i].toInt() and 255)
        }
    } else {
        val base64 = expected.replace('-', '+').replace('_', '/')
        runCatching { Base64.getDecoder().decode(base64).contentEquals(actual) }.getOrDefault(false)
    }
}

internal class ScriptFiles(root: File, private val downloader: ScriptDownloader) {
    companion object {
        /** Greasy Fork goes by the number and takes any name behind it */
        const val BUILT_IN = "https://update.greasyfork.org/scripts/614091/milky-way-animated"
    }

    private val scripts = File(root, "scripts")
    private val cache = File(root, "script_dependencies")
    private val downloads = Semaphore(4)

    fun initialize() {
        for (dir in listOf(scripts, cache)) {
            if (!dir.isDirectory && !dir.mkdirs()) throw IOException("Cannot create $dir")
        }
        // Left behind when the app is closed during a download.
        scripts.listFiles { file -> file.name.startsWith("install-") && file.name.endsWith(".tmp") }?.forEach { it.delete() }
    }

    fun script(filename: String): File {
        require(filename.isNotBlank() && filename !in listOf(".", "..") && File(filename).name == filename)
        return File(scripts, filename)
    }

    /** Scripts on disk, for rebuilding the list when its file cannot be read. */
    fun installed(): List<File> =
        scripts.listFiles { file -> file.isFile && file.name.endsWith(".js") }.orEmpty().sortedBy { it.name }

    fun temporary() = File.createTempFile("install-", ".tmp", scripts)

    fun fetch(input: String, temp: File): String {
        val url = ScriptUrls.normalize(input)
            ?: throw ScriptFailure(ScriptResult.Reason.HTTP_ERROR, "Invalid script URL")
        val mime = downloader.download(url, temp)
        return temp.readText().also { ScriptMetadata.validate(it, mime) }
    }

    fun update(info: ScriptInfo, current: String?, temp: File): String {
        val meta = current?.let { runCatching { ScriptMetadata.parse(it) }.getOrNull() }
        val fallback = meta?.downloadUrl
        val check = meta?.updateUrl ?: return fetch(fallback ?: info.url, temp)
        val result = fetch(check, temp)
        val latest = ScriptMetadata.parse(result)
        val download = latest.downloadUrl ?: fallback
        val headerOnly = !latest.raw && result.substringAfter(latest.header).isBlank()
        if (download != null && download != check) return fetch(download, temp)
        if (!headerOnly) return result
        if (info.url != check) return fetch(info.url, temp)
        throw ScriptFailure(ScriptResult.Reason.NOT_A_SCRIPT, "Update contained only metadata")
    }

    /**
     * The built-in script is two megabytes, so its version is looked up first. Only a later one replaces it: on Greasy Fork
     * the same number can belong to a file that differs from ours.
     */
    fun updateBuiltIn(current: String, temp: File): String {
        if (!isNewer(fetch("$BUILT_IN.meta.js", temp), current)) return current
        val body = fetch("$BUILT_IN.user.js", temp)
        return if (isNewer(body, current)) body else current
    }

    /** Is this the same script in a later version? */
    fun isNewer(text: String, than: String): Boolean {
        val (one, other) = runCatching { ScriptMetadata.parse(text) to ScriptMetadata.parse(than) }.getOrNull() ?: return false
        return one.namespace == other.namespace && ScriptVersion.isOlder(other.version, one.version)
    }

    // Pin each URL to its exact bytes. A failed multi-file update cannot change a live library.
    private fun cached(url: String, hash: String): File {
        require(hash.length == 43 && hash.all { it.isLetterOrDigit() || it == '-' || it == '_' })
        return File(cache, digest(url.toByteArray()) + "-" + hash)
    }

    fun cache(url: String, bytes: ByteArray): String {
        if (!cache.isDirectory && !cache.mkdirs() && !cache.isDirectory) throw IOException("Cache unavailable")
        val hash = digest(bytes)
        val target = cached(url, hash)
        if (!target.isFile || target.length() != bytes.size.toLong() || digest(target.readBytes()) != hash) {
            val temp = File.createTempFile("dependency-", ".tmp", cache)
            try {
                temp.writeBytes(bytes)
                temp.installAs(target)
            } finally {
                temp.delete()
            }
        }
        return hash
    }

    fun missing(pins: Map<String, String>) = pins.any { (url, hash) -> cached(url, hash).length() == 0L }

    fun prune(pins: List<Map<String, String>>) {
        val keep = pins.flatMap { it.map { (url, hash) -> cached(url, hash) } }.toHashSet()
        cache.listFiles()?.forEach { if (it !in keep) it.delete() }
    }

    // Older configurations used the complete URL as both the pin key and cache key.
    fun migratePins(pins: Map<String, String>): Map<String, String> = pins.entries.associate { (url, hash) ->
        val clean = url.substringBefore('#')
        if (clean != url) {
            val old = cached(url, hash)
            if (old.isFile && !cached(clean, hash).isFile) cache(clean, old.readBytes())
        }
        clean to hash
    }

    suspend fun fetchDependencies(
        meta: ScriptMetadata, base: String, previous: Map<String, String>
    ): Map<String, String> = coroutineScope {
        val urls = meta.dependencies(base)
        val libraries = meta.requires.map { urls.getValue(it) }.toSet()
        urls.keys.groupBy { urls.getValue(it) }.map { (url, declarations) ->
            async(Dispatchers.IO) {
                downloads.withPermit {
                    url to fetchDependency(url, declarations.flatMap(::hashes), url in libraries, previous[url])
                }
            }
        }.awaitAll().toMap()
    }

    private fun fetchDependency(url: String, checks: List<MatchResult>, library: Boolean, previous: String?): String {
        fun usable(hash: String): Boolean {
            val file = cached(url, hash)
            if (file.length() == 0L) return false
            val bytes = file.readBytes()
            if (digest(bytes) != hash || !verifies(bytes, checks)) return false
            return !library || runCatching { ScriptMetadata.validate(bytes.toString(Charsets.UTF_8)) }.isSuccess
        }
        if (checks.isNotEmpty()) {
            if (previous != null && usable(previous)) return previous
            val prefix = digest(url.toByteArray()) + "-"
            val candidates = cache.list().orEmpty().filter { it.startsWith(prefix) }.map { it.removePrefix(prefix) }
            candidates.firstOrNull { it != previous && usable(it) }?.let { return it }
        }
        val temp = temporary()
        try {
            val mime = downloader.download(url, temp)
            if (temp.length() == 0L) throw IOException("Empty response")
            val bytes = temp.readBytes()
            if (!verifies(bytes, checks)) throw IOException("Integrity mismatch")
            if (library) ScriptMetadata.validate(bytes.toString(Charsets.UTF_8), mime)
            return cache(url, bytes)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (checks.isEmpty() && previous != null && usable(previous)) return previous
            throw ScriptFailure(ScriptResult.Reason.DEPENDENCY, "Dependency $url failed: " + e.message)
        } finally {
            temp.delete()
        }
    }

    fun prepare(info: ScriptInfo, source: String, pins: Map<String, String>): ScriptSource {
        ScriptMetadata.validate(source)
        val meta = ScriptMetadata.parse(source)
        val urls = meta.dependencies(info.url)
        fun read(value: String): ByteArray {
            val url = urls.getValue(value)
            val hash = pins[url]
            val bytes = hash?.let { cached(url, it) }?.takeIf { it.length() > 0 }?.readBytes()
            if (bytes == null || digest(bytes) != hash || !verifies(bytes, hashes(value))) {
                throw ScriptFailure(ScriptResult.Reason.DEPENDENCY, "Missing or damaged dependency $url")
            }
            return bytes
        }
        val libraries = meta.requires.map { read(it).toString(Charsets.UTF_8).also { js -> ScriptMetadata.validate(js) } }
        val resources = meta.resources.mapValues { read(it.value) }
        return ScriptSource(info, meta, source, libraries, resources)
    }
}
