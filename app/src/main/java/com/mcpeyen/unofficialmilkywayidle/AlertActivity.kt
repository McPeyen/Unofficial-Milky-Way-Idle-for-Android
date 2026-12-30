package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Where a tapped notification leads. It shows nothing and only brings the app back the way it was left, so a
 * script that is being written stays open. The game hears about the tap once it is on screen.
 */
class AlertActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent.getIntExtra(EXTRA_NOTE, 0).let { if (it != 0) tapped += it }
        if (isTaskRoot) { // the app was closed, so start it as the launcher would
            packageManager.getLaunchIntentForPackage(packageName)
                ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                ?.let(::startActivity)
        }
        finish()
    }

    companion object {
        const val EXTRA_NOTE = "note"
        private val tapped = mutableListOf<Int>()

        fun takeTapped(): List<Int> = tapped.toList().also { tapped.clear() }
    }
}
