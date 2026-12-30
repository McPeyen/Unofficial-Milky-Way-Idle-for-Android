package com.mcpeyen.unofficialmilkywayidle

import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.core.graphics.Insets
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams

/** The loading screen, and the same screen when something is wrong. Covers the page until there is something to see. */
class ShellOverlay(parent: View) {
    private val root: View = parent.findViewById(R.id.shell_overlay)
    private val caption: TextView = parent.findViewById(R.id.floating_status)
    private val stars: ShellStarfield = root.findViewById(R.id.shell_stars)
    private val logo: View = root.findViewById(R.id.shell_logo)
    private val progress: View = root.findViewById(R.id.shell_progress)
    private val scroll: View = root.findViewById(R.id.shell_scroll)
    private val actions: LinearLayout = root.findViewById(R.id.shell_actions)
    private val status: TextView = root.findViewById(R.id.shell_status)
    private val primary: Button = root.findViewById(R.id.shell_primary)
    private val secondary: Button = root.findViewById(R.id.shell_secondary)

    var isShowing = true
        private set
    var floating = false
        set(value) {
            field = value
            root.isVisible = !value && isShowing
            caption.isVisible = value && isShowing
        }

    init {
        root.findViewById<TextView>(R.id.shell_version).text =
            root.context.getString(R.string.shell_version, BuildConfig.VERSION_NAME)
        root.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) root.post { arrange() }
        }
    }

    /** The sky runs behind the bars and the notch, the texts keep clear of them */
    fun fit(bars: Insets) = scroll.setPadding(bars.left, bars.top, bars.right, bars.bottom)

    /** A phone on its side has little height, so there the logo shrinks and the buttons sit side by side */
    private fun arrange() {
        val density = root.resources.displayMetrics.density
        val isLow = root.height < 480 * density
        val size = ((if (isLow) 64 else 108) * density).toInt()
        logo.updateLayoutParams { width = size; height = size }
        actions.orientation = if (isLow && root.width > 560 * density) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
    }

    fun loading(@StringRes text: Int) = show(root.context.getString(text), busy = true)

    /** [first] and [second] are a label and what it does */
    fun problem(text: String, first: Pair<Int, () -> Unit>, second: Pair<Int, () -> Unit>? = null, busy: Boolean = false) {
        show(text, busy)
        button(primary, first)
        button(secondary, second)
    }

    private fun show(text: String, busy: Boolean) {
        if (!isShowing) {
            isShowing = true
            root.animate().cancel()
            stars.rest()
            root.alpha = 1f
            root.isVisible = !floating
            logo.scaleX = 0.9f
            logo.scaleY = 0.9f
            logo.animate().scaleX(1f).scaleY(1f).setDuration(420).start()
        }
        progress.visibility = if (busy) View.VISIBLE else View.INVISIBLE
        status.text = text
        // A replacement WebView can take a while to reconnect. The full error and buttons wait for expansion.
        caption.text = if (busy) text else root.context.getString(R.string.floating_problem)
        caption.isVisible = floating
        button(primary, null)
        button(secondary, null)
    }

    private fun button(view: Button, action: Pair<Int, () -> Unit>?) {
        view.isVisible = action != null
        if (action != null) {
            view.setText(action.first)
            view.setOnClickListener { action.second() }
        }
    }

    fun hide() {
        if (!isShowing) return
        isShowing = false
        caption.isVisible = false
        if (floating) return
        stars.warp()
        root.animate().alpha(0f).setStartDelay(120).setDuration(320).withEndAction {
            root.isVisible = false
        }.start()
    }
}
