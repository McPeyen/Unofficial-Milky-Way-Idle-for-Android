package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONException
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class UserScriptManager internal constructor(
    root: File,
    private val legacy: File,
    private val bundled: () -> String?,
    downloader: ScriptDownloader = ScriptHttp,
) : ScriptRepository {
    companion object {
        private const val TOOLASHA = "toolasha.js"
        private const val TOOLASHA_URL = "https://greasyfork.org/en/scripts/562662-toolasha/code/script.user.js"
        private const val BUNDLE = "bundled-milky-way-animated.js"
        private const val BUNDLE_URL = "https://greasyfork.org/en/scripts/614091-milky-way-animated/code/script.user.js"
        private const val REPAIR_INTERVAL = 60 * 60 * 1000L
        private val interval = TimeUnit.HOURS.toMillis(12)
        private var instance: UserScriptManager? = null

        @Synchronized
        fun get(context: Context): UserScriptManager {
            val app = context.applicationContext
            return instance ?: UserScriptManager(
                app.filesDir, app.getDatabasePath("webviewgm"),
                { app.assets.open("bundled/milky-way-animated.user.js").bufferedReader().use { it.readText() } }
            ).also { instance = it }
        }
    }

    private val mutex = Mutex()
    private val updates = Mutex() // held during downloads, so that two rounds never fetch the same script
    private val working = ConcurrentHashMap<String, Mutex>() // per script: an update and a tap on its switch take turns
    private val repairs = ConcurrentHashMap<String, Long>() // when its missing libraries were last looked for
    private val config = ScriptConfig(root)
    private val files = ScriptFiles(root, downloader)
    internal val values = GmValues(File(root, "gm-values.db"))
    private val changes = MutableStateFlow(0)
    override val revision = changes.asStateFlow()
    private val errors = MutableStateFlow<Map<String, String>>(emptyMap())
    override val runErrors = errors.asStateFlow()
    private var enabledMetadata: List<ScriptMetadata>? = null

    internal fun report(filename: String, message: String?) {
        errors.update { if (message == null) it - filename else it + (filename to message.take(300)) }
    }

    private lateinit var entries: List<ScriptEntry>
    private val removedEntries = mutableMapOf<String, ScriptEntry>()
    /** The built-in script as it runs: the copy inside the app, or a newer one from Greasy Fork */
    private var builtIn: String? = null

    private suspend fun <T> locked(block: () -> T): T = withContext(Dispatchers.IO) {
        mutex.withLock {
            if (!::entries.isInitialized) seed()
            block()
        }
    }

    private fun read(info: ScriptInfo): String? {
        if (info.isBundled) return builtIn
        return files.script(info.filename).takeIf { it.isFile }?.readText()
    }

    private fun seed() {
        files.initialize()
        val stored = try {
            config.read()
        } catch (e: JSONException) {
            Log.e("Scripts", "The script list is damaged, rebuilding it", e)
            config.setAside()
            null
        }
        val toolasha = ScriptEntry(ScriptInfo(TOOLASHA, "Toolasha", TOOLASHA_URL, "", false, false, false, 0, null))
        val initial = stored ?: (listOf(toolasha) + files.installed().filter { it.name != TOOLASHA && it.name != BUNDLE }.map(::recovered))
        for (entry in initial) {
            val backup = files.script(entry.id + ".previous")
            if (backup.isFile) {
                val target = files.script(entry.id)
                if (target.isFile && digest(target.readBytes()) == entry.hash) backup.delete()
                else backup.installAs(target)
            }
        }
        val asset = try {
            bundled()
        } catch (_: IOException) {
            null
        }
        val old = initial.find { it.info.isBundled } // whatever it was called in an older version
        val newer = newerThan(asset, old)
        builtIn = newer ?: asset
        val meta = builtIn?.let { runCatching { ScriptMetadata.parse(it) }.getOrNull() }
        val bundle = ScriptEntry(
            ScriptInfo(
                BUNDLE, meta?.name.orEmpty().ifBlank { "Milky Way Animated" }, BUNDLE_URL, meta?.version.orEmpty(),
                old?.info?.isEnabled ?: true, false, true, if (newer != null) old?.info?.lastUpdated ?: 0 else 0,
                if (builtIn == null) ScriptResult.Reason.STORAGE.name else null
            ),
            checked = old?.checked ?: 0, pins = old?.pins.orEmpty(), hash = if (newer != null) old?.hash.orEmpty() else ""
        )
        val seeded = if (old == null) initial + bundle else initial.map { if (it === old) bundle else it }
        val imported = mutableMapOf<String, String>()
        try {
            values.initialize(seeded.map { it.info }, legacy, ::read) { url, bytes ->
                val clean = url.substringBefore('#')
                if (bytes.isNotEmpty()) imported[clean] = files.cache(clean, bytes)
            }
        } catch (e: Exception) { // scripts without their old values are better than no scripts, and it is tried again
            Log.e("Scripts", "Could not import the old values", e)
        }
        val migrated = seeded.map { it.copy(pins = files.migratePins(it.pins)) }
        val ready = if (imported.isEmpty()) migrated else migrated.map { entry ->
            val urls = runCatching {
                read(entry.info)?.let { ScriptMetadata.parse(it).dependencies(entry.info.url).values }
            }.getOrNull().orEmpty()
            entry.copy(pins = imported.filterKeys { it in urls } + entry.pins)
        }
        if (ready != stored) config.write(ready)
        files.prune(ready.map { it.pins })
        entries = ready
    }

    /** The built-in script as it came from Greasy Fork, until an app update brings the same version or a later one */
    private fun newerThan(asset: String?, entry: ScriptEntry?): String? {
        val file = files.script(BUNDLE)
        val text = file.takeIf { it.isFile && digest(it.readBytes()) == entry?.hash }?.readText()
        if (text != null && (asset == null || files.isNewer(text, asset))) return text
        file.delete()
        return null
    }

    /** Which scripts were switched on is lost with the list, so recovered ones start off. */
    private fun recovered(file: File): ScriptEntry {
        val meta = runCatching { ScriptMetadata.parse(file.readText()) }.getOrNull()
        val url = (meta?.downloadUrl ?: meta?.updateUrl).orEmpty()
        val name = meta?.name.orEmpty().ifBlank { file.name.removeSuffix(".js") }
        return ScriptEntry(
            ScriptInfo(file.name, name, url, meta?.version.orEmpty(), false, url.isEmpty(), false, file.lastModified(), null)
        )
    }

    private fun find(id: String) = entries.find { it.id == id }

    private fun ScriptEntry.awaitingEnable() =
        id == TOOLASHA && !info.isEnabled && !files.script(id).exists()

    private fun save(next: List<ScriptEntry>, contentChanged: Boolean = false) {
        val orderChanged = entries.filter { it.info.isEnabled }.map { it.id } !=
            next.filter { it.info.isEnabled }.map { it.id }
        config.write(next)
        entries = next
        if (orderChanged || contentChanged) {
            enabledMetadata = null
            changes.value++
        }
    }

    override suspend fun all() = locked { entries.map { it.info } }

    override suspend fun content(filename: String) = locked { find(filename)?.let { read(it.info) } }

    internal suspend fun sources(): List<ScriptSource> = mapSources { it }

    internal suspend fun metadata(): List<ScriptMetadata> = locked {
        enabledMetadata ?: loadSources { it.metadata }
    }

    internal suspend fun <T> mapSources(transform: (ScriptSource) -> T): List<T> = locked {
        loadSources(transform)
    }

    // Release each library and resource as soon as its wrapper has been built.
    private fun <T> loadSources(transform: (ScriptSource) -> T): List<T> {
        val result = mutableListOf<T>()
        val metadata = mutableListOf<ScriptMetadata>()
        val next = entries.map { entry ->
            if (!entry.info.isEnabled) return@map entry
            try {
                val body = read(entry.info) ?: throw IOException("Script unavailable")
                val source = files.prepare(entry.info, body, entry.pins)
                result.add(transform(source))
                metadata.add(source.metadata)
                if (entry.lacksLibrary()) entry.copy(info = entry.info.copy(lastError = null)) else entry // they were found after all
            } catch (e: Exception) {
                Log.w("Scripts", "Cannot load ${entry.info.name}", e)
                val reason = (e as? ScriptFailure)?.reason ?: ScriptResult.Reason.NOT_A_SCRIPT
                entry.copy(info = entry.info.copy(lastError = reason.name))
            }
        }
        if (next != entries) runCatching { save(next) }.onFailure { Log.e("Scripts", "Saving load errors", it) }
        enabledMetadata = metadata
        return result
    }

    override suspend fun addFromUrl(url: String, name: String?, enabled: Boolean) =
        install(name = name, url = url, enabled = enabled)

    override suspend fun addCustom(name: String?, content: String, enabled: Boolean) =
        install(name = name, text = content, enabled = enabled)

    override suspend fun replaceWithUrl(filename: String, name: String, url: String) =
        install(filename, name, url = url)

    override suspend fun replaceWithContent(filename: String, name: String, content: String) =
        install(filename, name, text = content)

    override suspend fun update(filename: String) = install(filename, updating = true)

    override suspend fun updateAll(force: Boolean): Map<String, ScriptResult> = updates.withLock {
        val now = System.currentTimeMillis()
        val due = locked {
            entries.filter {
                if (it.lacksLibrary()) force || now - (repairs[it.id] ?: 0) >= REPAIR_INTERVAL
                else it.remote && !it.awaitingEnable() &&
                    (force || it.checked == 0L || now < it.checked || now - it.checked >= interval)
            }.map { it.id to it.remote }
        }
        // Your own scripts have no newer version, but going through the installation again fetches their libraries
        due.associate { (id, remote) ->
            id to (if (remote) update(id) else install(id)).also { if (it is ScriptResult.Failed) repairs[id] = now }
        }
    }

    private fun ScriptEntry.lacksLibrary() =
        info.isEnabled && info.lastError == ScriptResult.Reason.DEPENDENCY.name

    override suspend fun setEnabled(filename: String, enabled: Boolean) {
        if (enabled) {
            install(filename, enabled = true)
        } else locked {
            val entry = find(filename) ?: return@locked
            if (entry.info.isEnabled) {
                save(entries.map { if (it === entry) it.copy(info = it.info.copy(isEnabled = false)) else it })
            }
        }
    }

    private data class Snapshot(
        val entry: ScriptEntry?,
        val content: String?,
        val available: Map<String, String>,
        val missingDependency: Boolean,
    )

    private suspend fun install(
        filename: String? = null,
        name: String? = null,
        url: String? = null,
        text: String? = null,
        enabled: Boolean? = null,
        updating: Boolean = false,
    ): ScriptResult =
        if (filename == null) installNow(null, name, url, text, enabled, updating)
        else working.getOrPut(filename) { Mutex() }.withLock { installNow(filename, name, url, text, enabled, updating) }

    private suspend fun installNow(
        filename: String?,
        name: String?,
        url: String?,
        text: String?,
        enabled: Boolean?,
        updating: Boolean,
    ): ScriptResult = withContext(Dispatchers.IO) {
        var snapshot: Snapshot? = null
        var pending: File? = null
        try {
            val before = locked {
                val entry = filename?.let { find(it) ?: throw IOException("Unknown script") }
                if (updating && entry?.awaitingEnable() == true) throw IOException("Enable Toolasha first")
                val available = mutableMapOf<String, String>()
                entries.forEach { available.putAll(it.pins) }
                val pins = entry?.pins.orEmpty()
                Snapshot(entry, entry?.let { read(it.info) }, available + pins, files.missing(pins))
            }
            snapshot = before
            val entry = before.entry
            val old = entry?.info
            // Switching it on, or looking for its libraries again
            val sameCode = old != null && text == null && url == null && !updating
            if (!sameCode && !updating && old?.isBundled == true) throw IOException("Bundled script is read-only")
            if (updating && entry?.remote != true) throw IOException("No update URL")
            val base = when {
                text != null -> ""
                url != null -> ScriptUrls.normalize(url)
                    ?: throw ScriptFailure(ScriptResult.Reason.HTTP_ERROR, "Invalid script URL")
                else -> old?.url.orEmpty()
            }
            val temp = files.temporary()
            pending = temp
            val fetched = when {
                text != null -> text.also { temp.writeText(it) }
                url != null -> files.fetch(base, temp)
                updating && old?.isBundled == true && before.content != null -> files.updateBuiltIn(before.content, temp)
                updating -> files.update(checkNotNull(old), before.content, temp)
                before.content != null -> before.content
                entry?.remote == true -> files.fetch(base, temp)
                else -> throw IOException("Script unavailable")
            }
            ScriptMetadata.validate(fetched)
            // A test version may point to the last official one for its updates
            val isOlder = updating && before.content != null &&
                ScriptVersion.isOlder(ScriptMetadata.parse(fetched).version, ScriptMetadata.parse(before.content).version)
            val body = if (isOlder) checkNotNull(before.content) else fetched
            val meta = ScriptMetadata.parse(body)
            val pins = files.fetchDependencies(meta, base, before.available)
            val now = System.currentTimeMillis()
            val twin = if (filename == null && url != null) locked { entries.find { sameScript(it, base, meta) } } else null
            if (twin?.info?.isBundled == true) return@withContext install(twin.id, enabled = enabled, updating = true)
            if (twin != null) return@withContext install(twin.id, name ?: twin.info.name, url = url, enabled = enabled)
            val id = filename ?: UUID.randomUUID().toString() + ".js"
            val info = ScriptInfo(
                id, name?.trim().orEmpty().ifBlank { old?.name ?: meta.name.ifBlank { "Untitled script" } },
                base, meta.version, enabled ?: old?.isEnabled ?: true,
                text != null || (url == null && old?.isCustom == true), old?.isBundled == true,
                if (before.content != null && (sameCode || old?.isBundled == true && before.content == body)) old?.lastUpdated ?: 0 else now, null
            )
            val changed = before.content != body || entry?.pins != pins || before.missingDependency
            val next = ScriptEntry(info, if (sameCode && before.content != null) entry?.checked ?: 0 else now,
                pins, digest(body.toByteArray()))
            // Downloads never hold the mutex. Only publish against the version we started with.
            locked {
                val current = find(id)
                if (current != entry && (current == null || entry == null ||
                        current.copy(info = current.info.copy(lastError = entry.info.lastError)) != entry)) {
                    throw IOException("Script changed during download")
                }
                val list = if (current == null) entries + next else entries.map { if (it === current) next else it }
                val effective = info.isEnabled && (changed || old == null || old.name != info.name || old.url != base)
                if (before.content != body) replace(temp, files.script(id)) {
                    save(list, effective)
                    if (info.isBundled) builtIn = body
                } else save(list, effective)
                if (changed) report(id, null)
            }
            ScriptResult.Ok(info, changed)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val reason = (e as? ScriptFailure)?.reason ?: ScriptResult.Reason.STORAGE
            val detail = e.message ?: reason.name
            val entry = snapshot?.entry
            if (entry != null) {
                runCatching {
                    locked {
                        if (find(entry.id) === entry) {
                            val failed = entry.copy(
                                // The built-in script works with or without its update
                                info = if (entry.info.isBundled) entry.info else entry.info.copy(lastError = reason.name),
                                checked = if (updating && reason != ScriptResult.Reason.OFFLINE) System.currentTimeMillis() else entry.checked
                            )
                            save(entries.map { if (it === entry) failed else it })
                        }
                    }
                }.onFailure { Log.e("Scripts", "Saving error", it) }
            }
            ScriptResult.Failed(reason, detail)
        } finally {
            pending?.delete()
        }
    }

    /** Installing something again brings the script up to date, and it keeps its place and saved values */
    private fun sameScript(entry: ScriptEntry, url: String, meta: ScriptMetadata): Boolean {
        if (!entry.remote) return false
        if (entry.info.url == url) return true
        val number = ScriptUrls.greasyForkNumber(url)
        if (number != null && number == ScriptUrls.greasyForkNumber(entry.info.url)) return true
        if (entry.info.isBundled) return false // the same script from elsewhere is a test version, and stays one of its own
        if (meta.name.isBlank() || meta.namespace.isBlank()) return false
        val own = runCatching { read(entry.info)?.let(ScriptMetadata::parse) }.getOrNull() ?: return false
        return own.name == meta.name && own.namespace == meta.namespace
    }

    private fun replace(temp: File, target: File, commit: () -> Unit) {
        val backup = files.script(target.name + ".previous")
        if (target.exists()) {
            val copy = files.temporary()
            try {
                target.copyTo(copy, overwrite = true)
                copy.installAs(backup)
            } finally {
                copy.delete()
            }
        }
        try {
            temp.installAs(target)
            commit()
        } catch (e: Exception) {
            if (backup.exists()) backup.installAs(target) else target.delete()
            throw e
        }
        backup.delete()
    }

    override suspend fun reorder(filenames: List<String>) = locked {
        val byId = entries.associateBy { it.id }
        val next = filenames.distinct().mapNotNull { byId[it] } + entries.filter { it.id !in filenames }
        if (next != entries) save(next)
    }

    override suspend fun remove(filename: String): RemovedScript? = locked {
        val entry = find(filename)?.takeUnless { it.info.isBundled } ?: return@locked null
        val removed = RemovedScript(entry.info, read(entry.info).orEmpty(), entries.indexOf(entry))
        save(entries - entry)
        report(filename, null)
        removedEntries[filename] = entry
        files.script(filename).delete()
        removed
    }

    override suspend fun restore(removed: RemovedScript) = locked {
        val id = removed.info.filename
        val entry = removedEntries[id] ?: return@locked
        if (find(id) != null) return@locked
        val next = entries.toMutableList().apply { add(removed.position.coerceIn(0, size), entry) }
        if (removed.content.isEmpty()) {
            save(next)
        } else {
            val temp = files.temporary()
            try {
                temp.writeText(removed.content)
                replace(temp, files.script(id)) { save(next) }
            } finally {
                temp.delete()
            }
        }
        removedEntries.remove(id)
        Unit
    }
}
