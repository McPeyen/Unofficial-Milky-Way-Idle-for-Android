package com.mcpeyen.unofficialmilkywayidle

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Paint
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.ColorUtils
import androidx.core.os.BundleCompat

/** The player's characters side by side on the home screen. Drawn only when something about it has changed, never on a clock. */
class CharacterWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val turn = goAsync()
        (context.applicationContext as McMilkyWayIdle).home.queue {
            try { draw(context, manager, ids) } finally { turn.finish() }
        }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
        onUpdate(context, manager, intArrayOf(id))

    companion object {
        private const val MOST_SIZES = 16 // more would throw

        fun component(context: Context) = ComponentName(context, CharacterWidget::class.java)

        fun update(context: Context) {
            val manager = context.getSystemService(AppWidgetManager::class.java) ?: return
            draw(context, manager, manager.getAppWidgetIds(component(context)))
        }

        private fun draw(context: Context, manager: AppWidgetManager, ids: IntArray) {
            if (ids.isEmpty()) return
            val tiles = CharacterTiles(context, CharacterStore(context))
            for (id in ids) {
                val options = manager.getAppWidgetOptions(id)
                val exact = if (Build.VERSION.SDK_INT < 31) null
                    else BundleCompat.getParcelableArrayList(options, AppWidgetManager.OPTION_APPWIDGET_SIZES, SizeF::class.java)?.distinct()
                if (Build.VERSION.SDK_INT >= 31 && !exact.isNullOrEmpty()) {
                    manager.updateAppWidget(id, RemoteViews(exact.take(MOST_SIZES).associateWith { tiles.views(it.width.toInt(), it.height.toInt()) }))
                    continue
                }
                fun size(key: String, other: Int) = options.getInt(key).takeIf { it > 0 } ?: other
                val upright = tiles.views(size(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 180), size(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 40))
                val sideways = tiles.views(size(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 180), size(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 40))
                manager.updateAppWidget(id, RemoteViews(sideways, upright))
            }
        }
    }
}

/** How the room in a widget is shared out, in dp. [text] is the size of the names, or null when they have to go. */
internal data class TileFit(val portrait: Float, val text: Float?, val side: Float, val above: Float) {
    companion object {
        const val BESIDE = 3f // on both sides of a tile
        private const val SMALL = 40f // a name may not press a portrait below this
        private const val READABLE = 9f
        private const val LINE = 1.4f // the height of a line to the size of its text

        /** [widest] is the width of the longest name in text of size 1 */
        fun of(width: Int, height: Int, count: Int, widest: Float, fontScale: Float): TileFit {
            val side = minOf(8f, height / 10f, width / 25f)
            val across = (width - 2 * side) / count - 2 * BESIDE
            val down = height - 2 * side
            val text = minOf(12 * fontScale, (across - 2) / widest, (down - SMALL) / LINE).takeIf { it >= READABLE }
            val line = (text ?: 0f) * LINE
            val portrait = minOf(across, down - line)
            return TileFit(portrait, text, side, (height - portrait - line) / 2)
        }
    }
}

internal class CharacterTiles(private val context: Context, store: CharacterStore) {
    private val characters = store.read()
    private val theme = AppSettings(context).theme
    private val backing = ColorUtils.blendARGB(theme.bar, Color.WHITE, 0.13f)
    private val pictures = characters.list.map { CharacterPicture.tile(it, store.portrait(it), backing, context.getColor(theme.accent)) }
    private val widest = Paint().run { textSize = 100f; characters.list.maxOfOrNull { measureText(it.name) / 100 } ?: 1f }

    fun views(width: Int, height: Int) = RemoteViews(context.packageName, R.layout.character_widget).apply {
        setInt(R.id.widget_surface, "setColorFilter", theme.bar)
        setOnClickPendingIntent(R.id.widget_root, app())
        setTextViewText(R.id.widget_empty, context.getString(R.string.widget_open))
        setViewVisibility(R.id.widget_empty, if (characters.list.isEmpty()) View.VISIBLE else View.GONE)
        removeAllViews(R.id.widget_tiles) // the launcher keeps those of the last time
        if (characters.list.isEmpty()) return@apply
        val fit = TileFit.of(width, height, characters.list.size, widest, context.resources.configuration.fontScale)
        val density = context.resources.displayMetrics.density
        val side = (fit.side * density).toInt()
        setViewPadding(R.id.widget_tiles, side, 0, side, 0)
        val beside = (TileFit.BESIDE * density).toInt()
        val above = (fit.above * density).toInt()
        for ((n, one) in characters.list.withIndex()) {
            val tile = tile(one, pictures[n], fit.text)
            tile.setViewPadding(R.id.tile, beside, above, beside, above) // in the tile, so a finger may miss the portrait
            addView(R.id.widget_tiles, tile)
        }
    }

    private fun tile(one: GameCharacter, picture: Bitmap, text: Float?) = RemoteViews(context.packageName, R.layout.character_widget_tile).apply {
        setImageViewBitmap(R.id.tile_portrait, picture)
        setViewVisibility(R.id.tile_name, if (text == null) View.GONE else View.VISIBLE)
        setTextViewText(R.id.tile_name, one.name)
        if (text != null) setTextViewTextSize(R.id.tile_name, TypedValue.COMPLEX_UNIT_DIP, text)
        setContentDescription(R.id.tile, one.name)
        val open = open(context, characters.origin, one)
        setOnClickPendingIntent(R.id.tile, PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE))
    }

    /** As the launcher does it, so the app comes back the way it was left */
    private fun app() = PendingIntent.getActivity(
        context, 0,
        Intent(context, MainActivity::class.java).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE
    )

    companion object {
        /** Each has an address of its own, by which Android tells them apart. The game comes to the front, and what lies over it closes. */
        fun open(context: Context, origin: String, one: GameCharacter): Intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(GameSite.address(origin, one.id)), context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
}
