package com.mcpeyen.unofficialmilkywayidle

import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDoneException
import android.util.Log
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.File
import java.net.URI

internal class GmValues(private val file: File) : Closeable {
    private var connection: SQLiteDatabase? = null
    private val db get() = connection ?: open().also { connection = it }
    /** Kept apart from the values, so that a new store after damage is not filled with values from before the upgrade */
    private val imported = File(file.path + ".imported")
    private val observers = mutableMapOf<GmBridge, (String, List<Change>) -> Unit>()

    private fun open(): SQLiteDatabase {
        // Android's own answer to damage is to delete the file
        val opened = SQLiteDatabase.openOrCreateDatabase(file.path, null) { damaged ->
            Log.e("GmValues", "The saved values are damaged, starting a new store")
            connection = null
            if (damaged.isOpen) damaged.close()
            file.renameTo(File(file.path + ".damaged"))
            for (leftover in listOf("-journal", "-wal", "-shm")) File(file.path + leftover).delete()
        }
        opened.execSQL(
            """CREATE TABLE IF NOT EXISTS gm_values (
               filename TEXT NOT NULL, key TEXT NOT NULL, json TEXT NOT NULL,
               PRIMARY KEY(filename, key))"""
        )
        return opened
    }

    data class Change(val key: String, val old: String?, val new: String?)

    @Synchronized
    fun attach(owner: GmBridge, notify: (String, List<Change>) -> Unit) {
        observers[owner] = notify
    }

    @Synchronized
    fun detach(owner: GmBridge) {
        observers.remove(owner)
        if (observers.isEmpty()) close()
    }

    @Synchronized
    fun initialize(
        scripts: List<ScriptInfo>,
        legacy: File,
        source: (ScriptInfo) -> String?,
        cache: (String, ByteArray) -> Unit,
    ) {
        db.beginTransaction()
        try {
            if (db.version == 0 && !imported.exists()) {
                if (legacy.isFile) {
                    // Writable, because the old app may have been closed in the middle of a write, which has to be undone
                    // before anything can be read. The empty handler keeps Android from deleting a damaged file.
                    SQLiteDatabase.openDatabase(legacy.path, null, SQLiteDatabase.OPEN_READWRITE) { }.use { old ->
                        migrate(old, scripts, source)
                        importDependencies(old, cache)
                    }
                }
            }
            db.version = 1
            // Removal stays undoable for the lifetime of this process.
            val installed = scripts.mapTo(hashSetOf()) { it.filename }
            val stale = mutableListOf<String>()
            db.rawQuery("SELECT DISTINCT filename FROM gm_values", null).use { rows ->
                while (rows.moveToNext()) {
                    val id = rows.getString(0)
                    if (id !in installed) stale.add(id)
                }
            }
            for (id in stale) db.delete("gm_values", "filename=?", arrayOf(id))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
            if (observers.isEmpty()) close()
        }
        imported.createNewFile()
    }

    private fun migrate(old: SQLiteDatabase, scripts: List<ScriptInfo>, source: (ScriptInfo) -> String?) {
        val identities = mutableMapOf<Pair<String, String>, String>()
        for (info in scripts) {
            if (info.isBundled) continue
            val metadata = runCatching { source(info)?.let { ScriptMetadata.parse(it) } }.getOrNull()
            val host = runCatching { URI(info.url).authority }.getOrNull().orEmpty()
            val name = metadata?.name.orEmpty().ifBlank {
                info.url.substringAfterLast('/').removeSuffix(".user.js").ifBlank { info.name }
            }
            val namespace = metadata?.namespace.orEmpty().ifBlank { host }
            identities[name to namespace] = info.filename
            identities[info.name to "com.mcpeyen.unofficialmilkywayidle"] = info.filename
            if (namespace.isNotEmpty()) identities[info.name to namespace] = info.filename
        }
        // A value may be too large for a cursor, so the cursor only finds the rows
        old.rawQuery("SELECT rowid, name, namespace, valuename FROM script_has_value", null).use { rows ->
            while (rows.moveToNext()) {
                val filename = identities[rows.getString(1) to rows.getString(2)] ?: continue
                val value = try {
                    old.compileStatement("SELECT value FROM script_has_value WHERE rowid=?").use {
                        it.bindLong(1, rows.getLong(0))
                        it.simpleQueryForString()
                    }
                } catch (e: Exception) {
                    Log.w("GmValues", "Could not read an old value of $filename", e)
                    null
                } ?: continue
                // The old bridge stored strings, even when they happened to look like JSON. When this fails, for lack of
                // space for example, all of it is undone and tried again the next time, without touching newer values.
                db.execSQL("INSERT OR IGNORE INTO gm_values VALUES (?, ?, ?)",
                    arrayOf(filename, rows.getString(3), JSONObject.quote(value)))
            }
        }
    }

    private fun importDependencies(old: SQLiteDatabase, cache: (String, ByteArray) -> Unit) {
        for ((table, column) in listOf("script_has_require" to "content", "script_has_resource" to "data")) {
            try {
                old.rawQuery("SELECT rowid, downloadurl FROM $table", null).use { rows ->
                    while (rows.moveToNext()) cache(rows.getString(1), blob(old, table, column, rows.getLong(0)))
                }
            } catch (e: Exception) {
                // Version 1 did not have these tables.
                Log.w("GmValues", "Could not import $table", e)
            }
        }
    }

    private fun blob(old: SQLiteDatabase, table: String, column: String, row: Long): ByteArray {
        val result = ByteArrayOutputStream()
        do {
            val part = old.rawQuery(
                "SELECT substr(CAST($column AS BLOB), ${result.size() + 1}, $BLOB_PART) FROM $table WHERE rowid=$row", null
            ).use { if (it.moveToFirst()) it.getBlob(0) ?: ByteArray(0) else ByteArray(0) }
            result.write(part)
        } while (part.size == BLOB_PART)
        return result.toByteArray()
    }

    // A single large string (e.g. game data) may not fit in a CursorWindow.
    @Synchronized
    fun get(filename: String, key: String): String? =
        db.compileStatement("SELECT json FROM gm_values WHERE filename=? AND key=?").use {
            it.bindString(1, filename)
            it.bindString(2, key)
            try { it.simpleQueryForString() } catch (_: SQLiteDoneException) { null }
        }

    @Synchronized
    fun read(filename: String, names: List<String>?): Map<String, String> = buildMap {
        for (name in names ?: keys(filename)) get(filename, name)?.let { put(name, it) }
    }

    @Synchronized
    fun change(owner: GmBridge, filename: String, updates: Map<String, String?>): List<Change> {
        val changes = mutableListOf<Change>()
        db.beginTransaction()
        try {
            for ((key, value) in updates) {
                val old = get(filename, key)
                if (value == old) continue
                if (value == null) delete(filename, key) else put(filename, key, value)
                changes.add(Change(key, old, value))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        if (changes.isNotEmpty()) {
            for ((other, notify) in observers) if (other !== owner) notify(filename, changes)
        }
        return changes
    }

    @Synchronized
    fun put(filename: String, key: String, json: String) {
        db.execSQL("INSERT OR REPLACE INTO gm_values VALUES (?, ?, ?)", arrayOf(filename, key, json))
    }

    @Synchronized
    fun delete(filename: String, key: String) {
        db.delete("gm_values", "filename=? AND key=?", arrayOf(filename, key))
    }

    @Synchronized
    fun keys(filename: String): List<String> = buildList {
        db.rawQuery("SELECT key FROM gm_values WHERE filename=?", arrayOf(filename)).use { rows ->
            while (rows.moveToNext()) add(rows.getString(0))
        }
    }

    @Synchronized
    override fun close() {
        connection?.close()
        connection = null
    }

    private companion object {
        const val BLOB_PART = 512 * 1024
    }
}
