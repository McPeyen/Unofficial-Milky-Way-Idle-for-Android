package com.mcpeyen.unofficialmilkywayidle

import android.app.Application
import android.util.AtomicFile
import android.util.Log
import androidx.annotation.StringRes
import androidx.core.util.readText
import androidx.core.util.writeText
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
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

    /** True while the player is asked about a draft of a script that has been replaced since. Until then nothing is shown. */
    val isAsking: StateFlow<Boolean> get() = _isAsking
    private val _isAsking = MutableStateFlow(false)
    private val answer = CompletableDeferred<Boolean>()

    /** The text as last seen on screen */
    var form = Form()
    var cursor = 0

    val isDirty: Boolean
        get() = _mode.value?.canSave == true && form != savedForm

    private var savedForm = Form()
    private var base = 0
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
            // The code behind a link changes with every update, and nobody types it
            base = if (mode == Mode.LINK) savedForm.copy(code = "").hashCode() else savedForm.hashCode()
            val draft = draft?.let { Drafts.read(it) }?.takeIf { mode.canSave }
            val typed = draft?.form?.let { if (mode == Mode.LINK) it.copy(code = code) else it }
            form = if (typed == null || typed == savedForm || draft.base != base && !wantsDraft()) savedForm else typed
            _mode.value = mode
        }
    }

    private suspend fun wantsDraft(): Boolean {
        _isAsking.value = true
        return answer.await().also { _isAsking.value = false }
    }

    fun answer(wantsDraft: Boolean) { answer.complete(wantsDraft) }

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
        // One left from an earlier visit would otherwise come back as this visit's text
        if (isDirty) Drafts.write(file, Draft(form, base)) else Drafts.delete(file)
    }

    /** The player is done with this text: it was saved or discarded */
    fun close() {
        isClosed = true
        draft?.let(Drafts::delete)
    }

    /** [base] tells which text of the script it was typed over */
    private class Draft(val form: Form, val base: Int)

    /** One after another, in the order asked for, and also once the screen that asked is gone */
    private object Drafts {
        @OptIn(ExperimentalCoroutinesApi::class)
        private val inTurn = CoroutineScope(Dispatchers.IO.limitedParallelism(1))

        fun write(file: AtomicFile, draft: Draft) {
            inTurn.launch {
                val text = draft.form.run { JSONObject().put("name", name).put("link", link).put("code", code) }.put("base", draft.base)
                try {
                    file.baseFile.parentFile?.mkdirs()
                    file.writeText(text.toString())
                } catch (e: IOException) {
                    Log.w("ScriptEditor", "Could not keep a draft", e)
                }
            }
        }

        fun delete(file: AtomicFile) { inTurn.launch { file.delete() } }

        suspend fun read(file: AtomicFile): Draft? = inTurn.async {
            try {
                JSONObject(file.readText()).run { Draft(Form(getString("name"), getString("link"), getString("code")), getInt("base")) }
            } catch (_: IOException) { // there is none
                null
            } catch (_: JSONException) {
                null
            }
        }.await()
    }
}
