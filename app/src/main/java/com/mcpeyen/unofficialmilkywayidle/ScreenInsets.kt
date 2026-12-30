package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.graphics.Color
import android.util.AttributeSet
import android.view.View
import android.widget.LinearLayout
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

/** Keep the native controls centred in the usable width, including after a resize without recreation. */
class ScreenColumn(context: Context, attrs: AttributeSet) : LinearLayout(context, attrs) {
    var safe = Insets.NONE
        set(value) {
            if (field == value) return
            field = value
            requestLayout()
        }

    init {
        ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
            safe = insets.getInsets(SAFE_AREA)
            insets
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec) - safe.left - safe.right
        val height = MeasureSpec.getSize(heightMeasureSpec) - safe.top - safe.bottom
        val density = resources.displayMetrics.density
        val gutter = (width - (640 * density).toInt()).coerceAtLeast(0) / 2
        setPadding(safe.left + gutter, safe.top, safe.right + gutter, safe.bottom)

        // Leave room for typing when a landscape keyboard takes most of the display.
        if (id == R.id.editor_root) {
            findViewById<View>(R.id.toolbar).visibility = if (height < 200 * density) GONE else VISIBLE
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
}
