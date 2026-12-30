package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.graphics.Color
import android.util.AttributeSet
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.withStyledAttributes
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

/**
 * Keeps clear of the system bars, the notch and the keyboard on its safeEdges, and in the middle of a screen that is
 * wider than its maxWidth. The view itself still fills the width, so a list can be scrolled from anywhere.
 */
class ScreenColumn(context: Context, attrs: AttributeSet) : LinearLayout(context, attrs) {
    private val own = Insets.of(paddingLeft, paddingTop, paddingRight, paddingBottom)
    private var safe = Insets.NONE
    private var widest = 0
    private var edges = 0

    init {
        context.withStyledAttributes(attrs, R.styleable.ScreenColumn) {
            widest = getDimensionPixelSize(R.styleable.ScreenColumn_android_maxWidth, Int.MAX_VALUE)
            edges = getInt(R.styleable.ScreenColumn_safeEdges, 0)
        }
        ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
            val all = insets.getInsets(SAFE_AREA)
            val sides = edges and SIDES != 0
            safe = Insets.of(
                if (sides) all.left else 0,
                if (edges and TOP != 0) all.top else 0,
                if (sides) all.right else 0,
                if (edges and BOTTOM != 0) all.bottom else 0,
            )
            requestLayout()
            insets
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val gutter = (MeasureSpec.getSize(widthMeasureSpec) - safe.left - safe.right - widest).coerceAtLeast(0) / 2
        val all = Insets.add(own, Insets.add(safe, Insets.of(gutter, 0, gutter, 0)))
        setPadding(all.left, all.top, all.right, all.bottom)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    private companion object {
        const val TOP = 1
        const val BOTTOM = 2
        const val SIDES = 4
    }
}
