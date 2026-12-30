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

/** Asks where to save a file that a page made (see assets/mods/save.js), one at a time. Create it with the activity. */
class PageFileSaver(private val activity: ComponentActivity, private val tell: (Int) -> Unit) {
    private class Request(val file: File, val picker: Intent)

    /** On disk, because Android may close the app while the file picker is open */
    private var pending: File? = null
    private val waiting = ArrayDeque<Request>()

    private val launcher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val file = pending ?: activity.savedStateRegistry.consumeRestoredStateForKey(STATE)?.getString(STATE)?.let(::File)
        val target = result.data?.data
        pending = null
        if (file != null) {
            if (result.resultCode == Activity.RESULT_OK && target != null) write(file, target) else file.delete()
        }
        waiting.removeFirstOrNull()?.let(::ask)
    }

    init {
        activity.savedStateRegistry.registerSavedStateProvider(STATE) { bundleOf(STATE to pending?.path) }
    }

    /** [message] is what the page sent */
    fun save(message: JSONObject) {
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
            if (file == null) return@launch tell(R.string.shell_save_failed)
            val picker = Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(message.optString("mime").substringBefore(';').ifBlank { "application/octet-stream" })
                .putExtra(Intent.EXTRA_TITLE, message.optString("name"))
            val request = Request(file, picker)
            if (pending == null) ask(request) else waiting += request
        }
    }

    private fun ask(request: Request) {
        pending = request.file
        try {
            launcher.launch(request.picker)
        } catch (_: ActivityNotFoundException) {
            pending = null
            request.file.delete()
            tell(R.string.shell_save_failed)
        }
    }

    private fun write(file: File, target: Uri) {
        activity.lifecycleScope.launch {
            val isSaved = withContext(Dispatchers.IO) {
                runCatching {
                    activity.contentResolver.openOutputStream(target, "wt")!!.use { out -> file.inputStream().use { it.copyTo(out) } }
                }.isSuccess.also { file.delete() }
            }
            tell(if (isSaved) R.string.shell_saved else R.string.shell_save_failed)
        }
    }

    private companion object {
        const val STATE = "page_file"
    }
}
