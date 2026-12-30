package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Base64

/** One of the player's characters. [look] names the pictures its portrait was drawn from, and is null without a portrait. */
internal data class GameCharacter(val id: Long, val name: String, val look: String? = null)

/** The characters on one site of the game, in its order. An id means somebody else on another site, so they never mix. */
internal data class Characters(val origin: String, val list: List<GameCharacter>) {
    /** The page with all characters was open: that is who there is */
    fun replacedBy(from: String, all: List<GameCharacter>) = Characters(from, all.map { it.copy(look = lookOf(from, it.id)) })

    /** Somebody is playing. Without room for one more, the last one goes. */
    fun with(from: String, one: GameCharacter): Characters {
        val known = if (from == origin) list else emptyList()
        val next = one.copy(look = one.look ?: lookOf(from, one.id))
        return Characters(from, if (known.any { it.id == one.id }) known.map { if (it.id == one.id) next else it } else known.take(MOST - 1) + next)
    }

    private fun lookOf(from: String, id: Long) = if (from == origin) list.firstOrNull { it.id == id }?.look else null

    /** Also what characters.js gets to see, so that it only speaks up when something is new */
    fun toJson(): JSONObject = JSONObject().put("origin", origin)
        .put("list", JSONArray(list.map { JSONObject().put("id", it.id).put("name", it.name).put("look", it.look) }))

    companion object {
        const val MOST = 4 // the slots on the game's own page
        val NONE = Characters("", emptyList())

        fun fromJson(json: JSONObject?): Characters {
            val list = json?.let(CharacterMessage::list) ?: return NONE
            val origin = json.optString("origin").takeIf { it in GameSite.ORIGINS } ?: return NONE
            val stored = json.getJSONArray("list")
            return Characters(origin, list.mapIndexed { n, one -> one.copy(look = CharacterMessage.look(stored.getJSONObject(n))) })
        }
    }
}

/** What characters.js tells the app. The user's scripts share the page and can say the same, so nothing is taken on trust. */
internal object CharacterMessage {
    const val MOST_ID = 9_007_199_254_740_991L // the largest whole number JavaScript is sure of
    private const val MOST_BASE64 = 200_000
    private val SIDES = 32L..256L
    private val LOOK = Regex("""[\w#~./%: -]{1,300}""")
    /** Its signature, and that the picture's size comes next */
    private val PNG = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52)

    /** Null as soon as one of them is wrong */
    fun list(message: JSONObject): List<GameCharacter>? {
        val list = message.opt("list") as? JSONArray ?: return null
        if (list.length() > Characters.MOST) return null
        val all = (0 until list.length()).map { n -> (list.opt(n) as? JSONObject)?.let(::character) ?: return null }
        return all.takeIf { all.distinctBy { it.id }.size == all.size }
    }

    fun character(message: JSONObject): GameCharacter? {
        val id = when (val n = message.opt("id")) { is Int -> n.toLong(); is Long -> n; else -> return null }
        val name = message.opt("name") as? String ?: return null
        if (id !in 1..MOST_ID || name.length > 64 || name.isBlank() || name.any(::isUnseen)) return null
        return GameCharacter(id, name)
    }

    /** Control characters, and those that turn the direction of the text or show nothing at all */
    private fun isUnseen(c: Char) = when (c.category) {
        CharCategory.CONTROL, CharCategory.FORMAT, CharCategory.LINE_SEPARATOR, CharCategory.PARAGRAPH_SEPARATOR -> true
        else -> false
    }

    fun look(message: JSONObject): String? = (message.opt("look") as? String)?.takeIf(LOOK::matches)

    /** The file as it came, if its head says that it is a small square PNG */
    fun picture(message: JSONObject): ByteArray? {
        val text = (message.opt("png") as? String)?.takeIf { it.length <= MOST_BASE64 } ?: return null
        val bytes = try { Base64.getDecoder().decode(text) } catch (_: IllegalArgumentException) { return null }
        if (bytes.size < PNG.size + 8 || PNG.indices.any { bytes[it] != PNG[it] }) return null
        fun number(at: Int) = (0..3).fold(0L) { sum, n -> sum * 256 + (bytes[at + n].toInt() and 255) }
        val side = number(PNG.size)
        return bytes.takeIf { side in SIDES && side == number(PNG.size + 4) }
    }
}

/** Names and portraits. They stay on this phone: Android leaves this folder out of every backup. */
internal class CharacterStore(context: Context) {
    private val folder = File(context.noBackupFilesDir, "characters")
    private val file = AtomicFile(File(folder, "list.json"))

    fun read(): Characters = synchronized(LOCK) {
        try {
            Characters.fromJson(parsePageMessage(file.readFully().decodeToString()))
        } catch (_: IOException) { // there is none yet
            Characters.NONE
        }
    }

    /** Both tell whether that changed something */
    fun replace(origin: String, all: List<GameCharacter>): Boolean = change { it.replacedBy(origin, all) }

    fun update(origin: String, one: GameCharacter, look: String?, picture: ByteArray?): Boolean = synchronized(LOCK) {
        val known = read().takeIf { it.origin == origin }?.list?.firstOrNull { it.id == one.id }
        val isNew = look != null && look != known?.look && picture != null && decode(picture) != null && image(one.id).save(picture)
        change { it.with(origin, one.copy(look = look.takeIf { isNew })) }
    }

    fun portrait(one: GameCharacter): Bitmap? = synchronized(LOCK) {
        if (one.look == null) null else try { decode(image(one.id).readFully()) } catch (_: IOException) { null }
    }

    private fun image(id: Long) = AtomicFile(File(folder, "$id.png"))

    private fun change(what: (Characters) -> Characters): Boolean = synchronized(LOCK) {
        val before = read()
        val after = what(before)
        if (after == before || !file.save(after.toJson().toString().encodeToByteArray())) return false
        for (one in before.list) if (after.list.none { it.id == one.id && it.look != null }) image(one.id).delete()
        true
    }

    private fun AtomicFile.save(bytes: ByteArray): Boolean = try {
        folder.mkdirs()
        val stream = startWrite()
        try { stream.write(bytes); finishWrite(stream) } catch (e: IOException) { failWrite(stream); throw e }
        true
    } catch (_: IOException) { // no space left. The page tells it again the next time.
        false
    }

    /** Asks for the size first, so that a small file cannot unpack into a huge picture */
    private fun decode(bytes: ByteArray): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outMimeType != "image/png" || bounds.outWidth !in 1..MOST_SIDE || bounds.outHeight !in 1..MOST_SIDE) return null
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }

    private companion object {
        val LOCK = Any()
        const val MOST_SIDE = 256
    }
}
