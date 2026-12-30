package com.mcpeyen.unofficialmilkywayidle

import android.view.View
import android.widget.Button
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.core.view.isVisible

/** The loading screen, and the same screen when something is wrong. Covers the page until there is something to see. */
class ShellOverlay(parent: View) {
    private val root: View = parent.findViewById(R.id.shell_overlay)
    private val caption: TextView = parent.findViewById(R.id.floating_status)
    private val stars: ShellStarfield = root.findViewById(R.id.shell_stars)
    private val logo: View = root.findViewById(R.id.shell_logo)
    private val progress: View = root.findViewById(R.id.shell_progress)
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
