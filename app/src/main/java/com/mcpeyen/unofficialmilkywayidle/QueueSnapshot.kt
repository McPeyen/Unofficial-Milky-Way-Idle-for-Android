package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import androidx.core.content.edit
import org.json.JSONException
import org.json.JSONObject

/** Keep the original game clock alongside the phone clock, even across a reboot. */
data class QueueSnapshot(
    val characterId: Long,
    val name: String,
    val action: String,
    val actionHrid: String,
    val now: Long,
    val receivedAt: Long,
    val endsAt: Long?,
    val limitAt: Long,
    val about: Boolean,
    val idle: Boolean,
    val queued: Int,
) {
    val phoneEnd: Long? get() = endsAt?.let { receivedAt + (it - now) }
    val phoneLimit: Long get() = receivedAt + (limitAt - now)

    fun encode(): String = JSONObject()
        .put("characterId", characterId).put("name", name)
        .put("action", action).put("actionHrid", actionHrid)
        .put("now", now).put("receivedAt", receivedAt)
        .put("endsAt", endsAt ?: JSONObject.NULL).put("limitAt", limitAt)
        .put("about", about).put("idle", idle).put("queued", queued).toString()

    companion object {
        private const val MONTH = 30L * 24 * 60 * 60 * 1000
        private val ACTION = Regex("/actions/[a-z0-9_/]+")

        private fun JSONObject.integer(key: String): Long? = when (val n = opt(key)) {
            is Long -> n
            is Int -> n.toLong()
            else -> null
        }

        private fun JSONObject.text(key: String, max: Int) = (opt(key) as? String)?.takeIf { value ->
            value.length <= max && value.none { it.isISOControl() || it in '\u202a'..'\u202e' }
        }

        fun parse(message: JSONObject, receivedAt: Long): QueueSnapshot? = with(message) {
            val id = integer("characterId") ?: return null
            val name = text("name", 64) ?: return null
            val action = text("action", 120) ?: return null
            val hrid = text("actionHrid", 160) ?: return null
            val now = integer("now") ?: return null
            val limit = integer("limitAt") ?: return null
            val end = if (opt("endsAt") === JSONObject.NULL) null else integer("endsAt") ?: return null
            val about = opt("about") as? Boolean ?: return null
            val idle = opt("idle") as? Boolean ?: return null
            val count = integer("queued") ?: return null
            if (id !in 1L..9_007_199_254_740_991L || name.isBlank() || count !in 0L..1000L) return null
            if (now !in (receivedAt - MONTH)..(receivedAt + MONTH) || limit !in (now + 1)..(now + MONTH)) return null
            if (end != null && end !in (now - MONTH)..(now + MONTH)) return null
            if (idle != (count == 0L)) return null
            if (idle && (action.isNotEmpty() || hrid.isNotEmpty() || end != null)) return null
            if (!idle && (action.isBlank() || !ACTION.matches(hrid))) return null
            QueueSnapshot(id, name, action, hrid, now, receivedAt, end, limit, about, idle, count.toInt())
        }

        fun decode(raw: String): QueueSnapshot? = try {
            val message = JSONObject(raw)
            message.integer("receivedAt")?.let { parse(message, it) }
        } catch (_: JSONException) {
            null
        }
    }
}

class QueueSnapshots(context: Context) {
    private val prefs = context.getSharedPreferences("queue_snapshots", Context.MODE_PRIVATE)

    fun read(id: Long): QueueSnapshot? = prefs.getString(id.toString(), null)?.let { QueueSnapshot.decode(it) }

    fun latest(): QueueSnapshot? = prefs.all.values.mapNotNull { QueueSnapshot.decode(it.toString()) }
        .maxByOrNull { it.receivedAt }

    fun save(snapshot: QueueSnapshot): Boolean {
        val previous = read(snapshot.characterId)
        if (previous != null && previous.now > snapshot.now) return false
        prefs.edit {
            if (previous == null && prefs.all.size >= 32) {
                // The page supplies the ids. Bound storage even if it keeps inventing new ones.
                val oldest = prefs.all.minByOrNull { QueueSnapshot.decode(it.value.toString())?.receivedAt ?: 0 }
                if (oldest != null) remove(oldest.key)
            }
            putString(snapshot.characterId.toString(), snapshot.encode())
        }
        return true
    }
}
