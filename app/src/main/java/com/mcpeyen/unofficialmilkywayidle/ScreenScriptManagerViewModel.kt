package com.mcpeyen.unofficialmilkywayidle

import android.app.Application
import android.net.Uri
import android.util.Log
import androidx.annotation.StringRes
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.IOException

/** Shared by the script list and its two sheets */
class ScriptManagerViewModel(application: Application) : AndroidViewModel(application) {
    sealed interface AddState {
        data object Idle : AddState
        data object Working : AddState
        data class Failed(@StringRes val text: Int) : AddState
        data object Done : AddState
    }

    /** [removed] is set when the message offers to undo a removal */
    class Message(val text: String, val removed: RemovedScript? = null)

    private val repository = ScriptRepository.get(application)

    private val _scripts = MutableStateFlow<List<ScriptInfo>?>(null)
    private val _updating = MutableStateFlow<Set<String>>(emptySet())
    private val _message = MutableStateFlow<Message?>(null)
    private val _addState = MutableStateFlow<AddState>(AddState.Idle)

    /** Null until the first load */
    val scripts: StateFlow<List<ScriptInfo>?> = _scripts.asStateFlow()
    val updating: StateFlow<Set<String>> = _updating.asStateFlow()
    val message: StateFlow<Message?> = _message.asStateFlow()
    val addState: StateFlow<AddState> = _addState.asStateFlow()
    val revision: StateFlow<Int> get() = repository.revision
    val runErrors: StateFlow<Map<String, String>> get() = repository.runErrors

    private var refreshJob: Job? = null
    private var addJob: Job? = null
    private var pendingChanges = 0
    private val switches = mutableMapOf<String, Mutex>()

    fun refresh() {
        // The last pending change refreshes; reading earlier would briefly show the old state again
        if (pendingChanges > 0) return
        refreshJob?.cancel()
        refreshJob = viewModelScope.launch {
            try {
                _scripts.value = repository.all()
            } catch (e: IOException) {
                Log.w("Scripts", "Could not read the scripts", e)
                showMessage(text(R.string.error_storage))
            }
        }
    }

    fun setEnabled(filename: String, enabled: Boolean) {
        _scripts.update { list ->
            list?.map { if (it.filename == filename) it.copy(isEnabled = enabled) else it }
        }
        // Switching on may download for a while, and switching off again has to wait its turn to have an effect
        val turn = switches.getOrPut(filename) { Mutex() }
        commit { turn.withLock { repository.setEnabled(filename, enabled) } }
    }

    fun move(filename: String, offset: Int) {
        val order = _scripts.value.orEmpty().map { it.filename }.toMutableList()
        val from = order.indexOf(filename)
        val to = from + offset
        if (from < 0 || to !in order.indices) return
        order.add(to, order.removeAt(from))
        reorder(order)
    }

    /** False when the scripts are already in this order */
    fun reorder(filenames: List<String>): Boolean {
        val current = _scripts.value ?: return false
        val positions = filenames.withIndex().associate { (index, filename) -> filename to index }
        val reordered = current.sortedBy { positions[it.filename] ?: Int.MAX_VALUE }
        if (reordered == current) return false
        _scripts.value = reordered
        commit { repository.reorder(reordered.map { it.filename }) }
        return true
    }

    fun remove(filename: String) = commit {
        val removed = repository.remove(filename)
        _message.value = if (removed == null) {
            Message(text(R.string.message_remove_failed))
        } else {
            Message(text(R.string.message_removed, removed.info.name), removed)
        }
    }

    fun restore(removed: RemovedScript) = commit { repository.restore(removed) }

    fun update(script: ScriptInfo) {
        if (script.filename in _updating.value) return
        _updating.update { it + script.filename }
        viewModelScope.launch {
            val result = repository.update(script.filename)
            _updating.update { it - script.filename }
            refresh()
            showMessage(
                when (result) {
                    is ScriptResult.Failed ->
                        text(R.string.message_update_failed, script.name, text(result.explanation()))
                    is ScriptResult.Ok -> text(
                        if (result.changed) R.string.message_updated else R.string.message_up_to_date,
                        result.script.name
                    )
                }
            )
        }
    }

    fun updateAll() {
        val targets = _scripts.value.orEmpty().filter { it.canUpdate }.map { it.filename }.toSet()
        if (targets.isEmpty()) {
            showMessage(text(R.string.message_nothing_to_update))
            return
        }
        if (_updating.value.containsAll(targets)) return
        _updating.update { it + targets }
        viewModelScope.launch {
            val results = repository.updateAll(force = true).values
            _updating.update { it - targets }
            refresh()
            showMessage(summaryOf(results))
        }
    }

    private fun summaryOf(results: Collection<ScriptResult>): String {
        val failed = results.filterIsInstance<ScriptResult.Failed>()
        val changed = results.count { it is ScriptResult.Ok && it.changed }
        if (failed.isEmpty() && changed == 0) return text(R.string.message_all_up_to_date)

        val parts = mutableListOf<String>()
        if (changed > 0) parts += quantityText(R.plurals.message_updated_count, changed)
        if (failed.isNotEmpty()) {
            parts += quantityText(R.plurals.message_failed_count, failed.size)
            val reasons = failed.map { it.explanation() }.distinct()
            parts += text(reasons.singleOrNull() ?: R.string.message_see_cards)
        }
        return parts.joinToString(" ")
    }

    fun add(link: String, name: String) {
        if (_addState.value == AddState.Working) return
        val url = scriptUrlOf(link)
        if (url == null) {
            _addState.value = AddState.Failed(R.string.error_link)
            return
        }
        _addState.value = AddState.Working
        addJob = viewModelScope.launch {
            when (val result = repository.addFromUrl(url, name.trim().ifEmpty { null })) {
                is ScriptResult.Failed -> _addState.value = AddState.Failed(result.explanation())
                is ScriptResult.Ok -> {
                    refresh()
                    showMessage(text(R.string.message_added, result.script.name))
                    _addState.value = AddState.Done
                }
            }
        }
    }

    /** Adds the file as a new script, or puts its code in place of [replacing] and keeps that script's name and settings */
    fun useFile(uri: Uri, replacing: String? = null) {
        viewModelScope.launch {
            val app = getApplication<Application>()
            val outcome = withContext(Dispatchers.IO + NonCancellable) {
                try {
                    val file = app.readScriptFile(uri) ?: return@withContext R.string.error_file_not_a_script
                    val result = if (replacing != null) {
                        val script = repository.all().find { it.filename == replacing }
                            ?: return@withContext R.string.editor_note_missing
                        repository.replaceWithContent(script.filename, script.name, file.code)
                    } else {
                        val ownName = runCatching { ScriptMetadata.parse(file.code).name }.getOrNull()
                        repository.addCustom(file.name.takeIf { ownName.isNullOrBlank() }, file.code)
                    }
                    when {
                        result is ScriptResult.Ok -> result
                        result is ScriptResult.Failed && result.reason == ScriptResult.Reason.NOT_A_SCRIPT ->
                            R.string.error_file_not_a_script
                        else -> (result as ScriptResult.Failed).explanation()
                    }
                } catch (e: IOException) {
                    R.string.error_file_unreadable
                } catch (e: SecurityException) {
                    R.string.error_file_unreadable
                }
            }
            refresh()
            showMessage(
                when {
                    outcome !is ScriptResult.Ok ->
                        text(R.string.message_file_failed, app.fileName(uri), text(outcome as Int))
                    replacing == null -> text(R.string.message_added, outcome.script.name)
                    outcome.changed -> text(R.string.message_updated, outcome.script.name)
                    else -> text(R.string.message_up_to_date, outcome.script.name)
                }
            )
        }
    }

    /** Stops a download that is still running and clears its outcome */
    fun resetAdd() {
        addJob?.cancel()
        _addState.value = AddState.Idle
    }

    fun showMessage(text: String) {
        _message.value = Message(text)
    }

    fun messageShown(message: Message) {
        _message.compareAndSet(message, null)
    }

    /** Leaving the screen right after a change must not lose it, so the write itself cannot be cancelled */
    private fun commit(change: suspend () -> Unit) {
        refreshJob?.cancel()
        pendingChanges++
        viewModelScope.launch {
            try {
                withContext(NonCancellable) { change() }
            } catch (e: IOException) {
                Log.w("Scripts", "Could not save a change", e)
                showMessage(text(R.string.error_storage))
            } finally {
                pendingChanges--
                refresh()
            }
        }
    }

    private fun text(@StringRes id: Int, vararg args: Any): String =
        getApplication<Application>().getString(id, *args)

    private fun quantityText(id: Int, count: Int): String =
        getApplication<Application>().resources.getQuantityString(id, count, count)
}
