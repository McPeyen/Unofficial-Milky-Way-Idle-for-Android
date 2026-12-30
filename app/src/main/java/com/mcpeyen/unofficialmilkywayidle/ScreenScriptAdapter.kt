package com.mcpeyen.unofficialmilkywayidle

import android.annotation.SuppressLint
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat.AccessibilityActionCompat
import androidx.core.view.isVisible
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.materialswitch.MaterialSwitch

data class ScriptRow(
    val script: ScriptInfo,
    val isUpdating: Boolean,
    val runError: String?,
    val canMoveUp: Boolean,
    val canMoveDown: Boolean,
)

/** Diffs synchronously instead of using ListAdapter: a drag needs its moves in the list at once */
class ScriptAdapter(private val listener: Listener) : RecyclerView.Adapter<ScriptAdapter.ViewHolder>() {
    interface Listener {
        fun onOpen(script: ScriptInfo)
        fun onToggle(script: ScriptInfo, enabled: Boolean)
        fun onMove(script: ScriptInfo, offset: Int)
        fun onDragStart(holder: RecyclerView.ViewHolder)
    }

    var rows: List<ScriptRow> = emptyList()
        private set

    fun submit(newRows: List<ScriptRow>) {
        val diff = DiffUtil.calculateDiff(RowDiff(rows, newRows))
        rows = newRows
        diff.dispatchUpdatesTo(this)
    }

    fun move(from: Int, to: Int) {
        rows = rows.toMutableList().apply { add(to, removeAt(from)) }
        notifyItemMoved(from, to)
    }

    override fun getItemCount(): Int = rows.size

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder =
        ViewHolder(LayoutInflater.from(parent.context).inflate(R.layout.item_script, parent, false))

    override fun onBindViewHolder(holder: ViewHolder, position: Int) = holder.bind(rows[position])

    inner class ViewHolder(view: View) : RecyclerView.ViewHolder(view) {
        private val dragHandle: View = view.findViewById(R.id.drag_handle)
        private val nameText: TextView = view.findViewById(R.id.script_name)
        private val statusText: TextView = view.findViewById(R.id.script_status)
        private val enabledSwitch: MaterialSwitch = view.findViewById(R.id.script_enabled)
        private val progress: View = view.findViewById(R.id.script_progress)
        private val moveActions = mutableListOf<Int>()

        init {
            ViewCompat.replaceAccessibilityAction(
                view,
                AccessibilityActionCompat.ACTION_CLICK,
                view.context.getString(R.string.show_options),
                null
            )
        }

        @SuppressLint("ClickableViewAccessibility")
        fun bind(row: ScriptRow) {
            val script = row.script
            val context = itemView.context
            val hasError = !row.isUpdating && (!script.lastError.isNullOrBlank() || row.runError != null)

            nameText.text = script.name
            statusText.text =
                if (row.isUpdating) context.getString(R.string.status_updating) else script.statusLine(context, row.runError)
            statusText.setTextColor(
                ContextCompat.getColor(context, if (hasError) R.color.warning else R.color.text_secondary)
            )
            progress.isVisible = row.isUpdating

            enabledSwitch.setOnCheckedChangeListener(null) // A recycled card must not report its new state as a tap
            enabledSwitch.isChecked = script.isEnabled
            enabledSwitch.contentDescription = context.getString(R.string.switch_description, script.name)
            enabledSwitch.setOnCheckedChangeListener { _, isChecked -> listener.onToggle(script, isChecked) }

            itemView.setOnClickListener { listener.onOpen(script) }
            dragHandle.setOnTouchListener { _, event ->
                if (event.actionMasked == MotionEvent.ACTION_DOWN) listener.onDragStart(this)
                false
            }

            moveActions.forEach { ViewCompat.removeAccessibilityAction(itemView, it) }
            moveActions.clear()
            if (row.canMoveUp) addMoveAction(R.string.action_move_up, script, -1)
            if (row.canMoveDown) addMoveAction(R.string.action_move_down, script, 1)
        }

        private fun addMoveAction(label: Int, script: ScriptInfo, offset: Int) {
            moveActions += ViewCompat.addAccessibilityAction(itemView, itemView.context.getString(label)) { _, _ ->
                listener.onMove(script, offset)
                true
            }
        }
    }

    private class RowDiff(
        private val old: List<ScriptRow>,
        private val new: List<ScriptRow>
    ) : DiffUtil.Callback() {
        override fun getOldListSize(): Int = old.size
        override fun getNewListSize(): Int = new.size
        override fun areItemsTheSame(oldPosition: Int, newPosition: Int): Boolean =
            old[oldPosition].script.filename == new[newPosition].script.filename

        override fun areContentsTheSame(oldPosition: Int, newPosition: Int): Boolean =
            old[oldPosition] == new[newPosition]

        // Any payload keeps the same card, so a switch finishes its animation instead of cross-fading
        override fun getChangePayload(oldPosition: Int, newPosition: Int): Any = Unit
    }
}
