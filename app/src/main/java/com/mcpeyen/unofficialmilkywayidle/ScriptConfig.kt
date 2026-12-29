package com.mcpeyen.unofficialmilkywayidle

import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

internal data class ScriptEntry(
    val info: ScriptInfo,
    val checked: Long = info.lastUpdated,
    val pins: Map<String, String> = emptyMap(),
    val hash: String = "",
) {
    val id get() = info.filename
    val remote get() = !info.isCustom && !info.isBundled && info.url.isNotBlank()

    fun json() = JSONObject().apply {
        put("filename", id)
        put("name", info.name)
        put("url", info.url)
        put("version", info.version)
        put("enabled", info.isEnabled)
        put("custom", info.isCustom)
        put("bundled", info.isBundled)
        put("lastUpdated", info.lastUpdated)
        put("lastError", info.lastError)
        put("checked", checked)
        put("pins", JSONObject(pins))
        put("hash", hash)
    }
}

internal class ScriptConfig(root: File) {
    private val file = AtomicFile(File(root, "scripts_config.json"))

    /** Moves an unreadable list out of the way, so that one bad write cannot lock the user out of their scripts. */
    fun setAside() {
        file.baseFile.renameTo(File(file.baseFile.path + ".damaged"))
        file.delete()
    }

    fun read(): List<ScriptEntry>? {
        val bytes = try {
            file.readFully()
        } catch (e: FileNotFoundException) {
            if (file.baseFile.exists() || File(file.baseFile.path + ".bak").exists()) throw e
            return null
        }
        val array = JSONObject(bytes.toString(Charsets.UTF_8)).getJSONArray("scripts")
        return List(array.length()) { index ->
            val row = array.getJSONObject(index)
            val info = ScriptInfo(
                row.getString("filename"), row.getString("name"), row.optString("url", ""),
                row.optString("version", ""), row.getBoolean("enabled"), row.optBoolean("custom"),
                row.optBoolean("bundled"), row.optLong("lastUpdated"),
                row.optString("lastError", "").ifEmpty { null }
            )
            val pins = row.optJSONObject("pins") ?: JSONObject()
            ScriptEntry(
                info, row.optLong("checked", info.lastUpdated),
                pins.keys().asSequence().associateWith { pins.getString(it) }, row.optString("hash", "")
            )
        }
    }

    fun write(entries: List<ScriptEntry>) {
        val scripts = JSONArray()
        entries.forEach { scripts.put(it.json()) }
        val bytes = JSONObject().put("scripts", scripts).toString().toByteArray()
        val stream = file.startWrite()
        try {
            stream.write(bytes)
            stream.fd.sync()
        } catch (e: Exception) {
            file.failWrite(stream)
            throw e
        }
        file.finishWrite(stream)
        // AtomicFile logs some rename failures instead of throwing.
        if (!file.readFully().contentEquals(bytes)) throw IOException("Could not save scripts_config.json")
    }
}
