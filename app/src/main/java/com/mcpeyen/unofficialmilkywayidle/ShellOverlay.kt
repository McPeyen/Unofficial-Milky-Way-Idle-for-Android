package com.mcpeyen.unofficialmilkywayidle

import android.view.View
import android.widget.Button
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.core.view.isVisible

/** The loading screen, and the same screen when something is wrong. Covers the page until there is something to see. */
class ShellOverlay(private val root: View) {
    private val stars: ShellStarfield = root.findViewById(R.id.shell_stars)
    private val logo: View = root.findViewById(R.id.shell_logo)
    private val progress: View = root.findViewById(R.id.shell_progress)
    private val status: TextView = root.findViewById(R.id.shell_status)
    private val primary: Button = root.findViewById(R.id.shell_primary)
    private val secondary: Button = root.findViewById(R.id.shell_secondary)

    val isShowing: Boolean get() = root.isVisible && !leaving
    private var leaving = false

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
            leaving = false
            root.animate().cancel()
            stars.rest()
            root.alpha = 1f
            root.isVisible = true
            logo.scaleX = 0.9f
            logo.scaleY = 0.9f
            logo.animate().scaleX(1f).scaleY(1f).setDuration(420).start()
        }
        progress.visibility = if (busy) View.VISIBLE else View.INVISIBLE
        status.text = text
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
        leaving = true
        stars.warp()
        root.animate().alpha(0f).setStartDelay(120).setDuration(320).withEndAction {
            root.isVisible = false
            leaving = false
        }.start()
    }
}
