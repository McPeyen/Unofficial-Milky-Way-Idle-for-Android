package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.content.ContextWrapper
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.core.graphics.createBitmap
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.io.File

/** Draws the widget with every number of characters, in every size, text size and theme, into files/widget-<text size>.png. Nothing may be cut off. */
@RunWith(AndroidJUnit4::class)
class CharacterWidgetLookTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app: Context = instrumentation.targetContext
    private val folder = File(app.cacheDir, "widget-test")
    private val site = "https://www.milkywayidle.com"
    private val settings = AppSettings(app)
    private val ownTheme = settings.theme

    /** The app's own characters stay out of it */
    private inner class Phone(base: Context) : ContextWrapper(base) {
        override fun getNoBackupFilesDir() = folder
    }
    private val store = CharacterStore(Phone(app))

    private val sizes = listOf(110 to 40, 110 to 160, 146 to 56, 180 to 40, 180 to 84, 220 to 110, 290 to 60, 290 to 160, 380 to 200)
    private val casts = listOf(
        emptyList(),
        listOf(GameCharacter(1, "Marigold")),
        listOf(GameCharacter(1, "Marigold"), GameCharacter(2, "奶牛奶牛")),
        listOf(GameCharacter(1, "Pip"), GameCharacter(2, "John Appleseed"), GameCharacter(3, "WWWWWWWWWWWWWWWW")),
        listOf(GameCharacter(1, "Pip"), GameCharacter(2, "Marigold"), GameCharacter(3, "Benchy"), GameCharacter(4, "Buttercup")),
    )

    @Before fun start() { folder.deleteRecursively() }

    @After fun stop() {
        settings.theme = ownTheme
        folder.deleteRecursively()
    }

    @Test fun nothingIsCutOffAtAnySize() {
        val faults = mutableListOf<String>()
        val density = app.resources.displayMetrics.density
        fun px(dp: Int) = (dp * density).toInt()
        for (font in listOf(1f, 1.3f, 2f)) {
            val context = Phone(app.createConfigurationContext(Configuration(app.resources.configuration).apply { fontScale = font }))
            val sheet = createBitmap(px(casts.size * (sizes.maxOf { it.first } + 8) + 8), px(sizes.sumOf { it.second + 8 } + 8))
            val canvas = Canvas(sheet).apply { drawColor(Color.rgb(90, 110, 130)) }
            for ((n, cast) in casts.withIndex()) {
                settings.theme = AppSettings.Theme.entries[n]
                store.replace(site, cast)
                // The second one has no portrait
                for (one in cast) if (one.id != 2L) assertTrue(store.update(site, one, "look", portrait()) || n > 1)
                instrumentation.runOnMainSync {
                    val tiles = CharacterTiles(context, store)
                    var top = px(8)
                    for ((w, h) in sizes) {
                        val view = tiles.views(w, h).apply(context, FrameLayout(context))
                        view.measure(View.MeasureSpec.makeMeasureSpec(px(w), View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(px(h), View.MeasureSpec.EXACTLY))
                        view.layout(0, 0, px(w), px(h))
                        canvas.save()
                        canvas.translate(px(8 + n * (sizes.maxOf { it.first } + 8)).toFloat(), top.toFloat())
                        view.draw(canvas)
                        canvas.restore()
                        look(view, cast, density).forEach { faults += "$it, ${cast.size} characters at ${w}x$h, text $font" }
                        top += px(h + 8)
                    }
                }
            }
            File(app.filesDir, "widget-$font.png").outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        assertTrue(faults.joinToString("\n"), faults.isEmpty())
    }

    @Test fun whatIsNoPortraitIsNotKept() {
        val jane = GameCharacter(1, "Jane")
        assertTrue(store.update(site, jane, "look", portrait()))
        assertEquals(192, store.portrait(store.read().list.single())?.width)
        // The head of a picture with nothing behind it: she keeps the one she had
        assertEquals(false, store.update(site, jane, "other", portrait().copyOf(60)))
        assertEquals("look", store.read().list.single().look)
        assertEquals(false, store.update(site, jane, "other", null))
        assertTrue(store.replace(site, emptyList()))
        assertNull(store.portrait(jane.copy(look = "look")))
        assertEquals(listOf("list.json"), File(folder, "characters").list()?.toList())
    }

    private fun portrait(): ByteArray {
        val picture = createBitmap(192, 192)
        Canvas(picture).apply {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            paint.color = Color.rgb(200, 60, 70)
            drawOval(26f, 104f, 166f, 192f, paint)
            paint.color = Color.rgb(240, 200, 170)
            drawCircle(96f, 72f, 50f, paint)
        }
        return ByteArrayOutputStream().also { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private fun look(root: View, cast: List<GameCharacter>, density: Float): List<String> {
        val faults = mutableListOf<String>()
        fun walk(view: View, left: Int, top: Int) {
            if (view.visibility != View.VISIBLE) return
            if (left < 0 || top < 0 || left + view.width > root.width || top + view.height > root.height) faults += "past the edge: $view"
            if (view is TextView) {
                val layout = view.layout
                val lines = if (view.id == R.id.tile_name) 1 else 2
                val room = view.height - view.compoundPaddingTop - view.compoundPaddingBottom
                if (layout == null || layout.lineCount > lines || layout.height > room || (0 until layout.lineCount).any { layout.getLineMax(it) > layout.width || layout.getEllipsisCount(it) > 0 })
                    faults += "cut off: ${view.text}"
                if (view.id == R.id.tile_name && view.textSize < 8.9f * density) faults += "too small to read: ${view.text}"
            }
            if (view is ImageView && view.id == R.id.tile_portrait && minOf(view.width, view.height) < (if (cast.size == 4) 19 else 25) * density) faults += "portrait of ${view.width / density} x ${view.height / density}"
            if (view is ViewGroup) for (i in 0 until view.childCount) view.getChildAt(i).let { walk(it, left + it.left, top + it.top) }
        }
        walk(root, 0, 0)
        val tiles = root.findViewById<ViewGroup>(R.id.widget_tiles)
        if ((0 until tiles.childCount).map { tiles.getChildAt(it).contentDescription } != cast.map { it.name }) faults += "not everybody is there"
        return faults
    }
}
