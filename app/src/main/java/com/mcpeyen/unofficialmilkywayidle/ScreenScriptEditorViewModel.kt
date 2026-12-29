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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/**
 * Holds the text across rotation. If the whole app is killed in the background, the code comes back from a
 * draft file instead, because it can be larger than the saved instance state allows.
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

    /** [restored] is the name and link typed before the app was killed, or null for a fresh start */
    fun load(filename: String?, restored: Form?) {
        if (draft != null) return
        this.filename = filename
        val draftId = filename?.let { Integer.toHexString(it.hashCode()) } ?: "new"
        draft = AtomicFile(File(getApplication<Application>().cacheDir, "script_draft_$draftId"))

        viewModelScope.launch {
            val script = filename?.let { id -> repository.all().firstOrNull { it.filename == id } }
            val code = script?.let { repository.content(it.filename) }.orEmpty()
            savedForm = Form(script?.name.orEmpty(), script?.url.orEmpty(), code)
            form = restored?.copy(code = readDraft() ?: code) ?: savedForm
            _mode.value = when {
                filename == null -> Mode.NEW
                script == null -> Mode.MISSING
                script.isBundled -> Mode.BUNDLED
                script.isCustom -> Mode.CODE
                else -> Mode.LINK
            }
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
                    deleteDraft()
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

    /** Called when the screen goes to the background, where the app can be killed without warning */
    fun saveDraft() {
        val file = draft ?: return
        if (!isDirty) {
            deleteDraft() // One left from an earlier visit would otherwise come back as this visit's text
            return
        }
        val code = form.code
        viewModelScope.launch(Dispatchers.IO) {
            try {
                synchronized(file) { file.writeText(code) }
            } catch (e: IOException) {
                Log.w("ScriptEditor", "Could not keep a draft", e)
            }
        }
    }

    fun deleteDraft() {
        val file = draft ?: return
        synchronized(file) { file.delete() }
    }

    private suspend fun readDraft(): String? = withContext(Dispatchers.IO) {
        try {
            draft?.readText()
        } catch (_: IOException) {
            null
        }
    }
}
