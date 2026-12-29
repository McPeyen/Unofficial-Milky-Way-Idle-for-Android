package com.mcpeyen.unofficialmilkywayidle

import android.graphics.Color
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

private val SAFE_AREA = WindowInsetsCompat.Type.systemBars() or
    WindowInsetsCompat.Type.displayCutout() or
    WindowInsetsCompat.Type.ime()

/** Light bar icons whatever the system setting, because every screen is dark */
fun ComponentActivity.enableDarkEdgeToEdge() {
    val bars = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
}

/** Adds the system bars, cutout and keyboard to the view's own padding on the chosen edges */
fun View.applySafeArea(top: Boolean = false, bottom: Boolean = false, sides: Boolean = true) {
    val own = Insets.of(paddingLeft, paddingTop, paddingRight, paddingBottom)
    ViewCompat.setOnApplyWindowInsetsListener(this) { view, windowInsets ->
        val safe = windowInsets.getInsets(SAFE_AREA)
        view.setPadding(
            if (sides) own.left + safe.left else view.paddingLeft,
            if (top) own.top + safe.top else view.paddingTop,
            if (sides) own.right + safe.right else view.paddingRight,
            if (bottom) own.bottom + safe.bottom else view.paddingBottom,
        )
        windowInsets
    }
}
