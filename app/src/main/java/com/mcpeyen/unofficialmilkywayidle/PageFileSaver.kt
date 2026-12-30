package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.os.bundleOf
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.IOException

/** Asks where to save files that a page made (see assets/mods/save.js), one at a time. Create it with the activity. */
class PageFileSaver(private val activity: ComponentActivity, private val tell: (Int) -> Unit) {
    private class Request(val file: File, val name: String, val mime: String, val done: (Boolean) -> Unit = {})

    /** The first one is being asked about. Kept on disk, because Android may close the app while the file picker is open. */
    private val queue = ArrayDeque<Request>()

    private val launcher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        restore()
        val request = queue.removeFirstOrNull() ?: return@registerForActivityResult
        val target = result.data?.data
        if (result.resultCode == Activity.RESULT_OK && target != null) {
            write(request, target)
        } else {
            request.file.delete()
            request.done(false)
        }
        askNext()
    }

    init {
        activity.savedStateRegistry.registerSavedStateProvider(STATE) {
            restore()
            bundleOf(STATE to queue.flatMap { listOf(it.file.path, it.name, it.mime) }.toTypedArray())
        }
    }

    private fun restore() {
        val saved = activity.savedStateRegistry.consumeRestoredStateForKey(STATE)?.getStringArray(STATE) ?: return
        saved.toList().chunked(3).asReversed().forEach { (path, name, mime) -> queue.addFirst(Request(File(path), name, mime)) }
    }

    /** [message] is what the page sent. [done] hears whether the file was saved, unless the app was closed in between. */
    fun save(message: JSONObject, done: (Boolean) -> Unit) {
        activity.lifecycleScope.launch {
            val file = withContext(Dispatchers.IO) {
                try {
                    val bytes = Base64.decode(message.optString("data"), Base64.DEFAULT)
                    File.createTempFile("save", null, activity.cacheDir).apply { writeBytes(bytes) }
                } catch (_: IOException) {
                    null
                } catch (_: IllegalArgumentException) {
                    null
                }
            }
            if (file == null) {
                tell(R.string.shell_save_failed)
                return@launch done(false)
            }
            val mime = message.optString("mime").substringBefore(';').ifBlank { "application/octet-stream" }
            queue += Request(file, message.optString("name"), mime, done)
            if (queue.size == 1) askNext()
        }
    }

    private fun askNext() {
        val request = queue.firstOrNull() ?: return
        val picker = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(request.mime)
            .putExtra(Intent.EXTRA_TITLE, request.name)
        try {
            launcher.launch(picker)
        } catch (_: ActivityNotFoundException) {
            queue.removeFirst()
            request.file.delete()
            tell(R.string.shell_save_failed)
            request.done(false)
            askNext()
        }
    }

    private fun write(request: Request, target: Uri) {
        activity.lifecycleScope.launch {
            val isSaved = withContext(Dispatchers.IO) {
                runCatching {
                    activity.contentResolver.openOutputStream(target, "wt")!!.use { out -> request.file.inputStream().use { it.copyTo(out) } }
                }.isSuccess.also { request.file.delete() }
            }
            tell(if (isSaved) R.string.shell_saved else R.string.shell_save_failed)
            request.done(isSaved)
        }
    }

    companion object {
        private const val STATE = "page_file"

        /** What save.js expects to hear back about [message] */
        fun answer(message: JSONObject, isSaved: Boolean): String =
            JSONObject().put("saved", message.optInt("id")).put("ok", isSaved).toString()
    }
}
