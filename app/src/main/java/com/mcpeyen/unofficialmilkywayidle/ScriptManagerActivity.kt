package com.mcpeyen.unofficialmilkywayidle

import android.app.Dialog
import android.content.ContentResolver
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.IntentCompat
import androidx.core.os.bundleOf
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import androidx.fragment.app.DialogFragment
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.ItemTouchHelper
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

class ScriptManagerActivity : AppCompatActivity(), ScriptAdapter.Listener {
    private val viewModel: ScriptManagerViewModel by viewModels()
    private val adapter = ScriptAdapter(this)
    private val dragHelper = ItemTouchHelper(DragCallback())

    private lateinit var scriptList: RecyclerView
    private lateinit var emptyState: View
    private lateinit var addButton: View
    private lateinit var reloadBar: View

    private var openedRevision = 0
    private var shownMessage: ScriptManagerViewModel.Message? = null

    // Rows that arrive during a drag wait here, or they would pull the card from under the finger
    private var isDragging = false
    private var waitingRows: List<ScriptRow>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableDarkEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_script_manager)
        openedRevision = savedInstanceState?.getInt(KEY_REVISION) ?: viewModel.revision.value

        scriptList = findViewById(R.id.script_list)
        emptyState = findViewById(R.id.empty_state)
        addButton = findViewById(R.id.add_button)
        reloadBar = findViewById(R.id.reload_bar)

        setUpToolbar()
        scriptList.layoutManager = LinearLayoutManager(this)
        scriptList.adapter = adapter
        dragHelper.attachToRecyclerView(scriptList)

        addButton.setOnClickListener { AddScriptSheet().showOnce(supportFragmentManager) }
        findViewById<View>(R.id.reload_button).setOnClickListener {
            setReloadResult(true)
            finish()
        }

        setUpInsets()
        observe()
        if (savedInstanceState == null) offerFile(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        offerFile(intent)
    }

    /** A .js file opened with or shared to the app. Any app can send one, so nothing happens without a yes. */
    private fun offerFile(intent: Intent) {
        val uri = when (intent.action) {
            Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            else -> intent.data
        }
        if (uri?.scheme == ContentResolver.SCHEME_CONTENT) AddFileDialog.create(uri).show(supportFragmentManager, null)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putInt(KEY_REVISION, openedRevision)
    }

    private fun setUpToolbar() {
        val toolbar: MaterialToolbar = findViewById(R.id.toolbar)
        toolbar.setNavigationOnClickListener { finish() }
        toolbar.menu.findItem(R.id.menu_app_settings).isVisible = intent.getBooleanExtra(EXTRA_IN_GAME, false)
        toolbar.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                R.id.menu_check_updates -> viewModel.updateAll()
                R.id.menu_app_settings -> {
                    setResult(RESULT_OK, Intent().putExtra(EXTRA_SETTINGS, true))
                    finish()
                }
            }
            true
        }
    }

    private fun setUpInsets() {
        // The list scrolls behind the navigation bar, but its last card can always clear the buttons
        val topBar = findViewById<View>(R.id.top_bar)
        val bottomArea = findViewById<View>(R.id.bottom_area)
        val fit = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            scriptList.post {
                for (view in listOf(scriptList, emptyState)) {
                    // The empty state is a column of its own and only needs the bottom
                    val left = if (view == scriptList) topBar.paddingLeft else 0
                    val right = if (view == scriptList) topBar.paddingRight else 0
                    if (view.paddingLeft != left || view.paddingRight != right || view.paddingBottom != bottomArea.height) {
                        view.updatePadding(left = left, right = right, bottom = bottomArea.height)
                    }
                }
            }
        }
        topBar.addOnLayoutChangeListener(fit)
        if (resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) sitSideBySide(bottomArea as LinearLayout)
        bottomArea.addOnLayoutChangeListener(fit)
    }

    /** On its side the phone is too low for the reload bar and the button on top of each other */
    private fun sitSideBySide(bottomArea: LinearLayout) {
        bottomArea.orientation = LinearLayout.HORIZONTAL
        bottomArea.gravity = Gravity.END
        bottomArea.isBaselineAligned = false
        addButton.updateLayoutParams<LinearLayout.LayoutParams> { gravity = Gravity.BOTTOM }
        bottomArea.removeView(reloadBar)
        bottomArea.addView(reloadBar, 0)
        reloadBar.updateLayoutParams<LinearLayout.LayoutParams> {
            width = 0
            weight = 1f
            gravity = Gravity.BOTTOM
            marginEnd = topMargin
        }
    }

    private fun observe() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    combine(viewModel.scripts, viewModel.updating, viewModel.runErrors) { scripts, updating, runErrors ->
                        scripts?.mapIndexed { index, script ->
                            ScriptRow(
                                script,
                                isUpdating = script.filename in updating,
                                runError = runErrors[script.filename].takeIf { script.isEnabled },
                                canMoveUp = index > 0,
                                canMoveDown = index < scripts.lastIndex
                            )
                        }
                    }.collect { rows -> if (rows != null) showRows(rows) }
                }
                launch {
                    // Also emits on every return to this screen, which picks up a rename made in the editor
                    viewModel.revision.collect { revision ->
                        viewModel.refresh()
                        showReloadBar(revision != openedRevision)
                    }
                }
                launch { viewModel.message.collect { showMessage(it) } }
            }
        }
    }

    private fun showRows(rows: List<ScriptRow>) {
        if (isDragging) {
            waitingRows = rows
            return
        }
        adapter.submit(rows)
        emptyState.isVisible = rows.isEmpty()
    }

    private fun showReloadBar(isDue: Boolean) {
        reloadBar.isVisible = isDue
        // The answer for leaving any other way than the Reload button
        if (isDue) setReloadResult(false)
    }

    private fun setReloadResult(reload: Boolean) {
        setResult(RESULT_OK, Intent().putExtra(EXTRA_RELOAD, reload))
    }

    private fun showMessage(message: ScriptManagerViewModel.Message?) {
        if (message == null || message === shownMessage) return
        shownMessage = message

        val duration = if (message.removed != null) UNDO_DURATION_MS else Snackbar.LENGTH_LONG
        val snackbar = Snackbar.make(findViewById<View>(R.id.root), message.text, duration)
        snackbar.setAnchorView(addButton)
        message.removed?.let { removed ->
            snackbar.setAction(R.string.undo) { viewModel.restore(removed) }
        }
        snackbar.addCallback(object : Snackbar.Callback() {
            override fun onDismissed(transientBottomBar: Snackbar?, event: Int) {
                // After a rotation the new screen shows the message again, so Undo stays available
                if (!isChangingConfigurations) viewModel.messageShown(message)
            }
        })
        snackbar.show()
    }

    override fun onOpen(script: ScriptInfo) {
        ScriptActionsSheet.create(script.filename).showOnce(supportFragmentManager)
    }

    override fun onToggle(script: ScriptInfo, enabled: Boolean) {
        viewModel.setEnabled(script.filename, enabled)
    }

    override fun onMove(script: ScriptInfo, offset: Int) {
        viewModel.move(script.filename, offset)
    }

    override fun onDragStart(holder: RecyclerView.ViewHolder) {
        dragHelper.startDrag(holder)
    }

    private fun finishDrag() {
        isDragging = false
        val rows = waitingRows
        waitingRows = null

        val isMoved = viewModel.reorder(adapter.rows.map { it.script.filename })
        if (!isMoved && rows != null) showRows(rows)
    }

    private inner class DragCallback : ItemTouchHelper.SimpleCallback(
        ItemTouchHelper.UP or ItemTouchHelper.DOWN, 0
    ) {
        override fun isLongPressDragEnabled(): Boolean = false

        override fun onSelectedChanged(viewHolder: RecyclerView.ViewHolder?, actionState: Int) {
            super.onSelectedChanged(viewHolder, actionState)
            if (actionState == ItemTouchHelper.ACTION_STATE_DRAG) isDragging = true
        }

        override fun onMove(
            recyclerView: RecyclerView,
            viewHolder: RecyclerView.ViewHolder,
            target: RecyclerView.ViewHolder
        ): Boolean {
            val from = viewHolder.bindingAdapterPosition
            val to = target.bindingAdapterPosition
            if (from == RecyclerView.NO_POSITION || to == RecyclerView.NO_POSITION) return false
            adapter.move(from, to)
            return true
        }

        override fun onSwiped(viewHolder: RecyclerView.ViewHolder, direction: Int) {
        }

        override fun clearView(recyclerView: RecyclerView, viewHolder: RecyclerView.ViewHolder) {
            super.clearView(recyclerView, viewHolder)
            // This can run during a layout pass, when the list must not change
            recyclerView.post { finishDrag() }
        }
    }

    companion object {
        /** Result extra: true when the user asked for the game to be reloaded */
        const val EXTRA_RELOAD = "reload"
        /** Result extra: true when the user wants the app's settings, which are a tab in the game */
        const val EXTRA_SETTINGS = "settings"
        /** Set when the game is showing behind this screen */
        const val EXTRA_IN_GAME = "in_game"

        private const val KEY_REVISION = "opened_revision"
        private const val UNDO_DURATION_MS = 8000
    }
}

class AddFileDialog : DialogFragment() {
    private val viewModel by lazy { ViewModelProvider(requireActivity())[ScriptManagerViewModel::class.java] }

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val uri = Uri.parse(requireArguments().getString(ARG_URI))
        return MaterialAlertDialogBuilder(requireContext())
            .setTitle(
                requireContext().displayName(uri)?.let { getString(R.string.install_title, it) }
                    ?: getString(R.string.install_title_unnamed)
            )
            .setMessage(R.string.install_warning)
            .setPositiveButton(R.string.add_script) { _, _ -> viewModel.useFile(uri) }
            .setNegativeButton(R.string.cancel, null)
            .create()
    }

    companion object {
        private const val ARG_URI = "uri"

        fun create(uri: Uri) = AddFileDialog().apply { arguments = bundleOf(ARG_URI to uri.toString()) }
    }
}
