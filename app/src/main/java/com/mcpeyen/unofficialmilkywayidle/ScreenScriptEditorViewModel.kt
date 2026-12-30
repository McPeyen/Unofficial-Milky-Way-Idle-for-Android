package com.mcpeyen.unofficialmilkywayidle

import android.app.Application
import android.util.AtomicFile
import android.util.Log
import androidx.annotation.StringRes
import androidx.core.util.readText
import androidx.core.util.writeText
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Holds the text across rotation. When the screen goes any other way than by saving or discarding, such as with a tap on a
 * character's widget or with the whole app, the text comes back from a draft file the next time this script is opened.
 */
class ScriptEditorViewModel(application: Application) : AndroidViewModel(application) {
    enum class Mode(val canSave: Boolean) {
        NEW(true),
        CODE(true),

        /** Installed from a link: the name and link can change, the code is only shown */
        LINK(true),
        BUNDLED(false),
        MISSING(false),
    }

    enum class Field { NAME, LINK, CODE }

    data class Form(val name: String = "", val link: String = "", val code: String = "")

    sealed interface SaveState {
        data object Idle : SaveState
        data object Saving : SaveState
        data class Failed(val field: Field, @StringRes val text: Int) : SaveState
        data object Done : SaveState
    }

    private val repository = ScriptRepository.get(application)
    private val _mode = MutableStateFlow<Mode?>(null)
    private val _saveState = MutableStateFlow<SaveState>(SaveState.Idle)

    /** Null until the script is loaded */
    val mode: StateFlow<Mode?> = _mode.asStateFlow()
    val saveState: StateFlow<SaveState> = _saveState.asStateFlow()

    /** The text as last seen on screen */
    var form = Form()
    var cursor = 0

    val isDirty: Boolean
        get() = _mode.value?.canSave == true && form != savedForm

    private var savedForm = Form()
    private var filename: String? = null
    private var draft: AtomicFile? = null
    private var isClosed = false

    fun load(filename: String?) {
        if (draft != null) return
        this.filename = filename
        val draftId = filename?.let { Integer.toHexString(it.hashCode()) } ?: "new"
        draft = AtomicFile(File(File(getApplication<Application>().noBackupFilesDir, "drafts"), draftId)) // Android may empty the cache

        viewModelScope.launch {
            val script = filename?.let { id -> repository.all().firstOrNull { it.filename == id } }
            val code = script?.let { repository.content(it.filename) }.orEmpty()
            savedForm = Form(script?.name.orEmpty(), script?.url.orEmpty(), code)
            val mode = when {
                filename == null -> Mode.NEW
                script == null -> Mode.MISSING
                script.isBundled -> Mode.BUNDLED
                script.isCustom -> Mode.CODE
                else -> Mode.LINK
            }
            val typed = readDraft()
            form = when {
                typed == null || !mode.canSave -> savedForm
                mode == Mode.LINK -> typed.copy(code = code) // which may have been updated since
                else -> typed
            }
            _mode.value = mode
        }
    }

    fun save() {
        val mode = _mode.value ?: return
        if (!mode.canSave || _saveState.value == SaveState.Saving) return

        val name = form.name.trim()
        val code = form.code
        // An unchanged link is kept as it is, even if it would not be accepted as a new one
        val link = if (form.link == savedForm.link) form.link else scriptUrlOf(form.link)

        val problem = when {
            mode != Mode.NEW && name.isEmpty() -> SaveState.Failed(Field.NAME, R.string.error_name)
            mode == Mode.LINK && link == null -> SaveState.Failed(Field.LINK, R.string.error_link)
            mode != Mode.LINK && code.isBlank() -> SaveState.Failed(Field.CODE, R.string.error_code_empty)
            else -> null
        }
        if (problem != null) {
            _saveState.value = problem
            return
        }
        if (!isDirty) {
            _saveState.value = SaveState.Done
            return
        }

        _saveState.value = SaveState.Saving
        viewModelScope.launch {
            val id = filename
            val result = when {
                id == null -> repository.addCustom(name.ifEmpty { null }, code)
                mode == Mode.LINK -> repository.replaceWithUrl(id, name, link.orEmpty())
                else -> repository.replaceWithContent(id, name, code)
            }
            _saveState.value = when (result) {
                is ScriptResult.Ok -> {
                    close()
                    SaveState.Done
                }
                is ScriptResult.Failed -> failure(mode, result)
            }
        }
    }

    private fun failure(mode: Mode, result: ScriptResult.Failed): SaveState = when {
        mode == Mode.LINK -> SaveState.Failed(Field.LINK, result.explanation())
        result.reason == ScriptResult.Reason.NOT_A_SCRIPT ->
            SaveState.Failed(Field.CODE, R.string.error_code_not_a_script)
        else -> SaveState.Failed(Field.CODE, result.explanation())
    }

    fun clearError() {
        if (_saveState.value is SaveState.Failed) _saveState.value = SaveState.Idle
    }

    /** Called when the screen is left, whatever happens to it then */
    fun saveDraft() {
        val file = draft ?: return
        if (isClosed || _mode.value == null) return
        if (!isDirty) {
            deleteDraft() // One left from an earlier visit would otherwise come back as this visit's text
            return
        }
        val text = JSONObject().put("name", form.name).put("link", form.link).put("code", form.code)
        viewModelScope.launch {
            withContext(NonCancellable + Dispatchers.IO) { // the screen may be going for good
                try {
                    synchronized(DRAFTS) {
                        file.baseFile.parentFile?.mkdirs()
                        file.writeText(text.toString())
                    }
                } catch (e: IOException) {
                    Log.w("ScriptEditor", "Could not keep a draft", e)
                }
            }
        }
    }

    /** The player is done with this text: it was saved or discarded */
    fun close() {
        isClosed = true
        deleteDraft()
    }

    private fun deleteDraft() {
        val file = draft ?: return
        synchronized(DRAFTS) { file.delete() }
    }

    private suspend fun readDraft(): Form? = withContext(Dispatchers.IO) {
        try {
            val text = synchronized(DRAFTS) { draft?.readText() } ?: return@withContext null
            JSONObject(text).run { Form(getString("name"), getString("link"), getString("code")) }
        } catch (_: IOException) { // there is none
            null
        } catch (_: JSONException) {
            null
        }
    }

    private companion object {
        val DRAFTS = Any()
    }
}
