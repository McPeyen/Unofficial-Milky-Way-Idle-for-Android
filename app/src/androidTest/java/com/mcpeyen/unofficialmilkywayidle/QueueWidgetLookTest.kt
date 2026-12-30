package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Draws the widget in every state and size into one picture, files/widget.png, and checks that no text is cut off. */
@RunWith(AndroidJUnit4::class)
class QueueWidgetLookTest {
    private val sizes = listOf(110 to 40, 146 to 56, 180 to 84, 250 to 56, 320 to 110)

    @Test fun everySizeShowsWholeTexts() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context: Context = instrumentation.targetContext
        val now = System.currentTimeMillis()
        fun snapshot(action: String, end: Long?, about: Boolean = false, queued: Int = 3) = QueueSnapshot(
            1, "Marigold", action, "/actions/milking/cow", now, now, end?.let { now + it }, now + 36_000_000, about, idle = false, queued = queued
        )
        val states = listOf(
            queueWidgetState(null, 0, now),
            queueWidgetState(snapshot("Holy Cow", 5_076_000), now, now),
            queueWidgetState(snapshot("Verdant Cheese Spatula", null, about = true), now, now),
            queueWidgetState(snapshot("Holy Cow", 1_000), now, now + 3_600_000),
            queueWidgetState(snapshot("Holy Cow", 5_076_000), now, now + 5 * 86_400_000L),
        )
        val density = context.resources.displayMetrics.density
        fun px(dp: Int) = (dp * density).toInt()
        val sheet = Bitmap.createBitmap(px(sizes.maxOf { it.first } + 16), px(states.size * sizes.sumOf { it.second + 8 } + 8), Bitmap.Config.ARGB_8888)
        val canvas = Canvas(sheet).apply { drawColor(Color.rgb(90, 110, 130)) }
        val cut = mutableListOf<String>()
        instrumentation.runOnMainSync {
            var top = px(8)
            for ((n, state) in states.withIndex()) for ((w, h) in sizes) {
                val view = QueueCard(context, state, if (n == 3) now + 3_600_000 else now).views(w, h).apply(context, FrameLayout(context))
                view.measure(View.MeasureSpec.makeMeasureSpec(px(w), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(px(h), View.MeasureSpec.EXACTLY))
                view.layout(0, 0, px(w), px(h))
                canvas.save()
                canvas.translate(px(8).toFloat(), top.toFloat())
                view.draw(canvas)
                canvas.restore()
                texts(view).forEach { text ->
                    val layout = text.layout ?: return@forEach
                    // Names can be any length, so the smallest size may shorten one. Everything else has to fit.
                    if (w == sizes.first().first && text.text.toString() == state.action) return@forEach
                    if ((0 until layout.lineCount).any { layout.getEllipsisCount(it) > 0 }) cut += "state $n at ${w}x$h: ${text.text}"
                }
                top += px(h + 8)
            }
        }
        File(context.filesDir, "widget.png").outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
        assertTrue(cut.joinToString("\n"), cut.isEmpty())
    }

    private fun texts(view: View): List<TextView> = when {
        view.visibility != View.VISIBLE -> emptyList()
        view is TextView -> listOf(view)
        view is android.view.ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
        else -> emptyList()
    }
}
