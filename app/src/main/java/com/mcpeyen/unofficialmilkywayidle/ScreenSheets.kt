package com.mcpeyen.unofficialmilkywayidle

import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.DialogInterface
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.LayoutRes
import androidx.core.content.getSystemService
import androidx.core.os.bundleOf
import androidx.core.view.allViews
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.FragmentManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.bottomsheet.BottomSheetDialogFragment
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputLayout
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch

private const val MAX_LINK_LENGTH = 4000

/** The phone's file picker, opened in Downloads because that is where browsers put scripts */
private class PickScriptFile : ActivityResultContracts.OpenDocument() {
    override fun createIntent(context: Context, input: Array<String>): Intent =
        super.createIntent(context, input).putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(DOWNLOADS))

    private companion object {
        const val DOWNLOADS = "content://com.android.externalstorage.documents/document/primary%3ADownload"
    }
}

/** A bottom sheet of the script list. Being a fragment, it comes back after rotation with its text. */
abstract class ScriptSheet(@LayoutRes private val layout: Int) : BottomSheetDialogFragment() {
    protected val viewModel: ScriptManagerViewModel by lazy {
        ViewModelProvider(requireActivity())[ScriptManagerViewModel::class.java]
    }

    fun showOnce(manager: FragmentManager) {
        val tag = javaClass.name
        if (!manager.isStateSaved && manager.findFragmentByTag(tag) == null) showNow(manager, tag)
    }

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val dialog = BottomSheetDialog(requireContext(), theme)
        dialog.behavior.skipCollapsed = true
        dialog.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        return dialog
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View = inflater.inflate(layout, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        // Inside a sheet the buttons come out with one line, whatever their style says, and large text needs two
        for (button in view.allViews.filterIsInstance<MaterialButton>()) {
            button.isSingleLine = false
            button.ellipsize = null
        }
    }

    /** Opens the phone's file picker. Any type is allowed, because apps label .js files in many ways. */
    protected fun ActivityResultLauncher<Array<String>>.chooseFile() {
        try {
            launch(arrayOf("*/*"))
        } catch (_: ActivityNotFoundException) {
            viewModel.showMessage(getString(R.string.error_no_file_picker))
            dismiss()
        }
    }

    protected fun <T> Flow<T>.collectWhileStarted(action: (T) -> Unit) {
        val owner = viewLifecycleOwner
        owner.lifecycleScope.launch {
            owner.repeatOnLifecycle(Lifecycle.State.STARTED) { collect { action(it) } }
        }
    }
}

/** What can be done with one script */
class ScriptActionsSheet : ScriptSheet(R.layout.sheet_script_actions) {
    private val pickReplacement = registerForActivityResult(PickScriptFile()) { uri ->
        if (uri != null) {
            viewModel.useFile(uri, replacing = requireArguments().getString(ARG_FILENAME))
            dismiss()
        }
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        val filename = requireArguments().getString(ARG_FILENAME)
        viewModel.scripts.collectWhileStarted { scripts ->
            if (scripts == null) return@collectWhileStarted
            val index = scripts.indexOfFirst { it.filename == filename }
            if (index < 0) dismiss() else render(view, scripts[index], index > 0, index < scripts.lastIndex)
        }
    }

    private fun render(view: View, script: ScriptInfo, canMoveUp: Boolean, canMoveDown: Boolean) {
        view.findViewById<TextView>(R.id.sheet_title).text = script.name
        view.findViewById<TextView>(R.id.sheet_status).text = script.statusLine(view.context, viewModel.runErrors.value[script.filename])

        view.findViewById<MaterialButton>(R.id.action_edit)
            .setText(if (script.isBundled) R.string.action_view_code else R.string.action_edit)

        view.onAction(R.id.action_update, isVisible = script.canUpdate) { viewModel.update(script) }
        view.onAction(R.id.action_edit) { startActivity(ScriptEditorActivity.intent(requireContext(), script.filename)) }
        view.findViewById<View>(R.id.action_replace_file).apply {
            isVisible = script.isCustom && !script.isBundled
            setOnClickListener { pickReplacement.chooseFile() } // The sheet has to stay to receive the file
        }
        view.onAction(R.id.action_copy_link, isVisible = script.url.isNotEmpty()) { copyLink(script) }
        view.onAction(R.id.action_move_up, isEnabled = canMoveUp) { viewModel.move(script.filename, -1) }
        view.onAction(R.id.action_move_down, isEnabled = canMoveDown) { viewModel.move(script.filename, 1) }
        view.onAction(R.id.action_remove, isVisible = !script.isBundled) { viewModel.remove(script.filename) }
    }

    private fun View.onAction(
        id: Int,
        isVisible: Boolean = true,
        isEnabled: Boolean = true,
        action: () -> Unit
    ) {
        val button = findViewById<View>(id)
        button.isVisible = isVisible
        button.isEnabled = isEnabled
        button.setOnClickListener {
            action()
            dismiss()
        }
    }

    private fun copyLink(script: ScriptInfo) {
        requireContext().getSystemService<ClipboardManager>()
            ?.setPrimaryClip(ClipData.newPlainText(script.name, script.url))
        // Newer versions of Android show their own confirmation
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            viewModel.showMessage(getString(R.string.message_link_copied))
        }
    }

    companion object {
        private const val ARG_FILENAME = "filename"

        fun create(filename: String): ScriptActionsSheet =
            ScriptActionsSheet().apply { arguments = bundleOf(ARG_FILENAME to filename) }
    }
}

class AddScriptSheet : ScriptSheet(R.layout.sheet_add_script) {
    private val pickFile = registerForActivityResult(PickScriptFile()) { uri ->
        if (uri != null) {
            viewModel.useFile(uri)
            close()
        }
    }

    private lateinit var linkLayout: TextInputLayout
    private lateinit var linkField: EditText
    private lateinit var nameLayout: TextInputLayout
    private lateinit var nameField: EditText
    private lateinit var progress: View
    private lateinit var addButton: MaterialButton

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        linkLayout = view.findViewById(R.id.link_layout)
        linkField = view.findViewById(R.id.link_field)
        nameLayout = view.findViewById(R.id.name_layout)
        nameField = view.findViewById(R.id.name_field)
        progress = view.findViewById(R.id.add_progress)
        addButton = view.findViewById(R.id.add_confirm)

        linkLayout.setEndIconOnClickListener { pasteLink() }
        nameField.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) add()
            actionId == EditorInfo.IME_ACTION_DONE
        }
        addButton.setOnClickListener { add() }
        view.findViewById<View>(R.id.add_file).setOnClickListener { pickFile.chooseFile() }
        view.findViewById<View>(R.id.add_write_code).setOnClickListener {
            startActivity(Intent(requireContext(), ScriptEditorActivity::class.java))
            close()
        }
        view.findViewById<View>(R.id.add_find).setOnClickListener {
            startActivity(SiteActivity.intent(requireContext(), SiteActivity.FIND_SCRIPTS_URL))
            close()
        }

        viewModel.addState.collectWhileStarted { render(it) }
    }

    override fun onViewStateRestored(savedInstanceState: Bundle?) {
        super.onViewStateRestored(savedInstanceState)
        // Only from here on: restoring the text would otherwise count as typing and clear the error
        linkField.doAfterTextChanged {
            if (viewModel.addState.value is ScriptManagerViewModel.AddState.Failed) viewModel.resetAdd()
        }
    }

    // Swiping the sheet away is the way to stop a slow download. Not called on rotation.
    override fun onCancel(dialog: DialogInterface) {
        super.onCancel(dialog)
        viewModel.resetAdd()
    }

    private fun render(state: ScriptManagerViewModel.AddState) {
        if (state == ScriptManagerViewModel.AddState.Done) {
            close()
            return
        }
        val isWorking = state == ScriptManagerViewModel.AddState.Working
        progress.isInvisible = !isWorking
        linkLayout.isEnabled = !isWorking
        nameLayout.isEnabled = !isWorking
        addButton.isEnabled = !isWorking
        addButton.setText(if (isWorking) R.string.adding else R.string.add_script)
        linkLayout.error = (state as? ScriptManagerViewModel.AddState.Failed)?.let { getString(it.text) }
    }

    private fun add() = viewModel.add(linkField.text.toString(), nameField.text.toString())

    private fun pasteLink() {
        val clip = requireContext().getSystemService<ClipboardManager>()?.primaryClip ?: return
        if (clip.itemCount == 0) return
        val text = clip.getItemAt(0).coerceToText(requireContext()).toString().trim()
        linkField.setText(text.take(MAX_LINK_LENGTH))
        linkField.setSelection(linkField.length())
    }

    private fun close() {
        viewModel.resetAdd()
        dismiss()
    }
}
