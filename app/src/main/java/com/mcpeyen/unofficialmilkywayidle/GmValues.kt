package com.mcpeyen.unofficialmilkywayidle

import android.database.sqlite.SQLiteDatabase
import android.util.Log
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.net.URI

internal class GmValues(private val file: File) : Closeable {
    private val db by lazy { SQLiteDatabase.openOrCreateDatabase(file, null) }

    fun initialize(
        scripts: List<ScriptInfo>,
        legacy: File,
        source: (ScriptInfo) -> String?,
        cache: (String, ByteArray) -> Unit,
    ) {
        db.beginTransaction()
        try {
            db.execSQL(
                """CREATE TABLE IF NOT EXISTS gm_values (
                   filename TEXT NOT NULL, key TEXT NOT NULL, json TEXT NOT NULL,
                   PRIMARY KEY(filename, key))"""
            )
            if (db.version == 0) {
                if (legacy.isFile) {
                    SQLiteDatabase.openDatabase(legacy.path, null, SQLiteDatabase.OPEN_READONLY).use { old ->
                        migrate(old, scripts, source)
                        importDependencies(old, cache)
                    }
                }
                db.version = 1
            }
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
        }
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
        old.rawQuery("SELECT name, namespace, valuename, value FROM script_has_value", null).use { rows ->
            while (rows.moveToNext()) {
                val filename = identities[rows.getString(0) to rows.getString(1)] ?: continue
                // The old bridge stored strings, even when they happened to look like JSON.
                put(filename, rows.getString(2), JSONObject.quote(rows.getString(3)))
            }
        }
    }

    private fun importDependencies(old: SQLiteDatabase, cache: (String, ByteArray) -> Unit) {
        for ((table, column) in listOf("script_has_require" to "content", "script_has_resource" to "data")) {
            try {
                old.rawQuery("SELECT downloadurl, CAST($column AS BLOB) FROM $table", null).use { rows ->
                    while (rows.moveToNext()) cache(rows.getString(0), rows.getBlob(1))
                }
            } catch (e: Exception) {
                // Version 1 did not have these tables.
                Log.w("GmValues", "Could not import $table", e)
            }
        }
    }

    fun get(filename: String, key: String): String? =
        db.rawQuery("SELECT json FROM gm_values WHERE filename=? AND key=?", arrayOf(filename, key)).use {
            if (it.moveToFirst()) it.getString(0) else null
        }

    fun put(filename: String, key: String, json: String) {
        db.execSQL("INSERT OR REPLACE INTO gm_values VALUES (?, ?, ?)", arrayOf(filename, key, json))
    }

    fun delete(filename: String, key: String) {
        db.delete("gm_values", "filename=? AND key=?", arrayOf(filename, key))
    }

    fun keys(filename: String): List<String> = buildList {
        db.rawQuery("SELECT key FROM gm_values WHERE filename=?", arrayOf(filename)).use { rows ->
            while (rows.moveToNext()) add(rows.getString(0))
        }
    }

    override fun close() = db.close()
}
