package com.mcpeyen.unofficialmilkywayidle

import android.app.Dialog
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.InputFilter
import android.view.View
import android.widget.EditText
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.widget.NestedScrollView
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.DialogFragment
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import com.google.android.material.textfield.TextInputLayout
import com.mcpeyen.unofficialmilkywayidle.ScriptEditorViewModel.Field
import com.mcpeyen.unofficialmilkywayidle.ScriptEditorViewModel.Mode
import com.mcpeyen.unofficialmilkywayidle.ScriptEditorViewModel.SaveState
import kotlinx.coroutines.launch

class ScriptEditorActivity : AppCompatActivity() {
    private val viewModel: ScriptEditorViewModel by viewModels()

    private lateinit var toolbar: MaterialToolbar
    private lateinit var saveButton: View
    private lateinit var progress: View
    private lateinit var scroll: NestedScrollView
    private lateinit var nameLayout: TextInputLayout
    private lateinit var nameField: EditText
    private lateinit var linkLayout: TextInputLayout
    private lateinit var linkField: EditText
    private lateinit var errorText: TextView
    private lateinit var codeField: EditText

    /** Until the loaded script is on screen, the empty fields must not be mistaken for the user's text */
    private var isFilled = false
    private var isCodeEdited = false

    private val confirmDiscard = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            readFields()
            if (viewModel.isDirty) {
                DiscardChangesDialog().show(supportFragmentManager, null)
            } else {
                finish()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableDarkEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_script_editor)

        toolbar = findViewById(R.id.toolbar)
        saveButton = findViewById(R.id.save_button)
        progress = findViewById(R.id.editor_progress)
        scroll = findViewById(R.id.editor_scroll)
        nameLayout = findViewById(R.id.name_layout)
        nameField = findViewById(R.id.name_field)
        linkLayout = findViewById(R.id.link_layout)
        linkField = findViewById(R.id.link_field)
        errorText = findViewById(R.id.editor_error)
        codeField = findViewById(R.id.code_field)

        onBackPressedDispatcher.addCallback(this, confirmDiscard)
        toolbar.setNavigationOnClickListener { onBackPressedDispatcher.onBackPressed() }
        saveButton.setOnClickListener {
            readFields()
            viewModel.save()
        }
        keepCursorAboveKeyboard()
        makeRoomForTyping()

        viewModel.load(intent.getStringExtra(EXTRA_FILENAME))

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    viewModel.mode.collect { mode ->
                        if (mode != null && !isFilled) fill(mode)
                    }
                }
                launch {
                    viewModel.isAsking.collect { isAsking ->
                        if (isAsking && supportFragmentManager.findFragmentByTag(OLD_DRAFT) == null) OldDraftDialog().show(supportFragmentManager, OLD_DRAFT)
                    }
                }
                launch {
                    viewModel.saveState.collect { state ->
                        if (state == SaveState.Done) finish() else render(state)
                    }
                }
            }
        }
    }

    /** Not in onStop: by then this script may have been opened anew */
    override fun onPause() {
        super.onPause()
        readFields()
        if (!isChangingConfigurations) viewModel.saveDraft()
    }

    fun answer(wantsDraft: Boolean) = viewModel.answer(wantsDraft)

    fun discardChanges() {
        viewModel.close()
        finish()
    }

    private fun fill(mode: Mode) {
        findViewById<TextView>(R.id.editor_title).setText(
            when (mode) {
                Mode.NEW -> R.string.editor_new
                Mode.CODE, Mode.LINK -> R.string.editor_edit
                Mode.BUNDLED, Mode.MISSING -> R.string.editor_view
            }
        )
        // Laying out a script of several hundred kilobytes would freeze the screen for seconds
        val isTooLarge = mode == Mode.CODE && viewModel.form.code.length > MAX_EDITED_LENGTH
        val note = when (mode) {
            Mode.NEW -> R.string.editor_note_new
            Mode.CODE -> if (isTooLarge) R.string.editor_note_large else null
            Mode.LINK -> R.string.editor_note_link
            Mode.BUNDLED -> R.string.editor_note_bundled
            Mode.MISSING -> R.string.editor_note_missing
        }
        val isReadOnly = isTooLarge || mode != Mode.NEW && mode != Mode.CODE
        val isCut = isReadOnly && viewModel.form.code.length > MAX_SHOWN_LENGTH
        findViewById<TextView>(R.id.editor_note).apply {
            isVisible = note != null
            text = listOfNotNull(note, if (isCut && !isTooLarge) R.string.editor_note_cut else null).joinToString(" ") { getString(it) }
        }

        nameLayout.isVisible = mode != Mode.MISSING
        linkLayout.isVisible = mode == Mode.LINK
        codeField.isVisible = mode != Mode.MISSING
        if (isReadOnly) {
            codeField.hint = null
            codeField.keyListener = null
            codeField.setTextIsSelectable(true)
        }

        nameField.setText(viewModel.form.name)
        linkField.setText(viewModel.form.link)
        codeField.setText(
            if (isCut) viewModel.form.code.take(MAX_SHOWN_LENGTH).substringBeforeLast('\n') else viewModel.form.code
        )
        codeField.setSelection(viewModel.cursor.coerceIn(0, codeField.length()))
        if (!isReadOnly) {
            codeField.filters += InputFilter { source, start, end, dest, dstart, dend ->
                val isTooMuch = end - start > 1 && dest.length - (dend - dstart) + (end - start) > MAX_PASTED_LENGTH
                if (!isTooMuch) return@InputFilter null
                Snackbar.make(scroll, R.string.editor_paste_large, Snackbar.LENGTH_LONG).show()
                dest.subSequence(dstart, dend)
            }
        }

        nameField.doAfterTextChanged { onEdited() }
        linkField.doAfterTextChanged { onEdited() }
        codeField.doAfterTextChanged {
            isCodeEdited = true
            onEdited()
        }

        isFilled = true
        confirmDiscard.isEnabled = viewModel.isDirty
        findViewById<View>(R.id.editor_body).isVisible = true
        render(viewModel.saveState.value)
    }

    private fun onEdited() {
        confirmDiscard.isEnabled = true
        viewModel.clearError()
    }

    private fun render(state: SaveState) {
        val isSaving = state == SaveState.Saving
        val canEdit = viewModel.mode.value?.canSave == true && !isSaving
        progress.isInvisible = isFilled && !isSaving
        saveButton.isVisible = viewModel.mode.value?.canSave == true
        saveButton.isEnabled = canEdit
        nameLayout.isEnabled = canEdit
        linkLayout.isEnabled = canEdit
        codeField.isEnabled = !isSaving

        val failure = state as? SaveState.Failed
        nameLayout.error = failure.textFor(Field.NAME)
        linkLayout.error = failure.textFor(Field.LINK)
        errorText.text = failure.textFor(Field.CODE)
        errorText.isVisible = failure?.field == Field.CODE
        if (failure != null) scroll.smoothScrollTo(0, 0)
    }

    private fun SaveState.Failed?.textFor(field: Field): String? =
        if (this != null && this.field == field) getString(text) else null

    /** Copies what is on screen to the view model. Reading all the code on every keystroke would be slow. */
    private fun readFields() {
        if (!isFilled) return
        viewModel.form = viewModel.form.copy(
            name = nameField.text.toString(),
            link = linkField.text.toString(),
            code = if (isCodeEdited) codeField.text.toString() else viewModel.form.code
        )
        viewModel.cursor = codeField.selectionStart.coerceAtLeast(0)
    }

    private fun keepCursorAboveKeyboard() {
        scroll.addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (bottom - top < oldBottom - oldTop && codeField.isFocused) {
                codeField.post { codeField.bringPointIntoView(codeField.selectionEnd.coerceAtLeast(0)) }
            }
        }
    }

    /** On a phone on its side the keyboard leaves only a few lines, so the bar gives up its place until it closes */
    private fun makeRoomForTyping() {
        findViewById<View>(R.id.root).addOnLayoutChangeListener { root, _, _, _, _, _, _, _, _ ->
            val isTyping = ViewCompat.getRootWindowInsets(root)?.isVisible(WindowInsetsCompat.Type.ime()) == true
            val isLow = isTyping && root.height - root.paddingBottom < MIN_HEIGHT_WITH_BAR * resources.displayMetrics.density
            if (toolbar.isVisible == isLow) root.post { toolbar.isVisible = !isLow }
        }
    }

    companion object {
        /** The script to edit. Without it the editor starts a new one. */
        const val EXTRA_FILENAME = "filename"

        private const val OLD_DRAFT = "old draft"
        private const val MIN_HEIGHT_WITH_BAR = 260
        private const val MAX_SHOWN_LENGTH = 40_000
        private const val MAX_EDITED_LENGTH = 120_000
        private const val MAX_PASTED_LENGTH = 100_000 // less, so that a script never outgrows the editor by typing on

        fun intent(context: Context, filename: String): Intent =
            Intent(context, ScriptEditorActivity::class.java).putExtra(EXTRA_FILENAME, filename)
    }
}

/** A fragment so that it survives rotation without leaking its window */
class DiscardChangesDialog : DialogFragment() {
    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog =
        MaterialAlertDialogBuilder(requireContext())
            .setTitle(R.string.discard_title)
            .setMessage(R.string.discard_body)
            .setPositiveButton(R.string.discard) { _, _ -> (activity as? ScriptEditorActivity)?.discardChanges() }
            .setNegativeButton(R.string.keep_editing, null)
            .create()
}

/** The script has been replaced since the player typed something and left */
class OldDraftDialog : DialogFragment() {
    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        isCancelable = false // the text is on neither side until there is an answer
        return MaterialAlertDialogBuilder(requireContext())
            .setTitle(R.string.old_draft_title)
            .setMessage(R.string.old_draft_body)
            .setPositiveButton(R.string.old_draft_use) { _, _ -> (activity as? ScriptEditorActivity)?.answer(true) }
            .setNegativeButton(R.string.discard) { _, _ -> (activity as? ScriptEditorActivity)?.answer(false) }
            .create()
    }
}
