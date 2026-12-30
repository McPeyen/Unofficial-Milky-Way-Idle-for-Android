package com.mcpeyen.unofficialmilkywayidle

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Paint
import android.os.Bundle
import android.os.SystemClock
import android.text.format.DateFormat
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import java.util.Date

class QueueWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        QueueAlarms(context).refresh()
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        QueueAlarms(context).refresh()
    }

    override fun onDisabled(context: Context) {
        QueueAlarms(context).refresh()
    }

    companion object {
        internal fun update(context: Context, now: Long, read: () -> QueueWidgetState): Long? {
            val manager = context.getSystemService(AppWidgetManager::class.java) ?: return null
            val ids = manager.getAppWidgetIds(ComponentName(context, QueueWidget::class.java))
            if (ids.isEmpty()) return null
            val state = read()
            val card = QueueCard(context, state, now)
            for (id in ids) {
                val options = manager.getAppWidgetOptions(id)
                val portrait = card.views(
                    options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 110),
                    options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 40)
                )
                val landscape = card.views(
                    options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 110),
                    options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 40)
                )
                manager.updateAppWidget(id, RemoteViews(landscape, portrait))
            }
            return state.nextUpdate
        }
    }
}

internal class QueueCard(private val context: Context, private val state: QueueWidgetState, private val now: Long) {
    private val theme = AppSettings(context).theme
    private val open = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
        PendingIntent.FLAG_IMMUTABLE
    )
    private val base = state.countdown?.let { SystemClock.elapsedRealtime() + (it - now) }
    private val time = state.displayTime?.let { DateFormat.getTimeFormat(context).format(Date(it)) }
    private val paint = Paint().apply { textSize = 100f }
    private val scale = context.resources.configuration.fontScale

    private fun width(text: String, size: Float) = paint.measureText(text) * size / 100f

    fun views(widthDp: Int, heightDp: Int) = RemoteViews(context.packageName, R.layout.queue_widget).apply {
        val w = widthDp.coerceAtLeast(110)
        val h = heightDp.coerceAtLeast(40)
        val padding = (w / 15).coerceAtMost(16)
        val space = w - 2f * padding
        val wide = space >= 180 * scale
        val badge = state.badge(wide)?.let { context.getString(it, state.daysOld ?: state.waiting) }
        val header = space - (badge?.let { width(it, 13 * scale) + 5 } ?: 0f)
        val wrap = state.action?.let { h >= 54 && width(it, 12 * scale) > header - 2 } == true
        val split = base != null && !wide && h >= (if (wrap) 76 else 54)
        val rows = 2 + (if (split) 1 else 0) + (if (wrap) 1 else 0)
        val name = state.character?.takeIf { h >= (rows + 1) * 19 && width(it, 10f) <= space - 2 }
        val lines = rows + (if (name != null) 1 else 0)
        val line = (h - 4f) / lines / 1.23f
        val small = minOf(13 * scale, line)
        val large = minOf((if (h >= 90) 20 else 16) * scale, line)
        val inline = base != null && !split
        val compact = inline && !wide
        val title = state.title()?.let { context.getString(it) } ?: state.action.orEmpty()
        val detail = state.detail(compact)?.let { context.getString(it, time ?: checkNotNull(state.daysOld)) }

        fun label(id: Int, value: String?, size: Float, room: Float = space) {
            setViewVisibility(id, if (value == null) View.GONE else View.VISIBLE)
            if (value == null) return
            setTextViewText(id, value)
            val fit = (room - 2) / width(value, 1f)
            setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, minOf(size, fit.coerceAtLeast(10f)))
        }

        setOnClickPendingIntent(R.id.widget_root, open)
        setInt(R.id.widget_surface, "setColorFilter", theme.bar)
        val inset = (padding * context.resources.displayMetrics.density).toInt()
        setViewPadding(R.id.widget_content, inset, 0, inset, 0)
        label(R.id.widget_character, name, small)
        label(R.id.widget_badge, badge, small)
        setTextColor(R.id.widget_badge, context.getColor(theme.accent))
        val named = state.character?.takeIf { name == null }?.let { context.getString(R.string.widget_named, it, title) }
            ?.takeIf { width(it, small) < header - 4 }
        val multiline = state.character == null || wrap
        setInt(R.id.widget_title, "setMaxLines", if (multiline) 2 else 1)
        label(R.id.widget_title, named ?: title, large, if (multiline) header * 1.75f else header)
        setTextColor(R.id.widget_title, context.getColor(if (state.since != null) R.color.warning else R.color.text_primary))

        // Reserve the longest clock the launcher can show between updates.
        val clock = if ((state.countdown ?: now) - now >= 360_000_000L) "100:00:00" else "10:00:00"
        val ratio = minOf(1f, (space - 4) / (width(clock, large) + if (inline) width(detail.orEmpty(), small) else 0f))
        setViewVisibility(R.id.widget_sample, View.GONE)
        setViewVisibility(R.id.widget_clock, if (base == null) View.GONE else View.VISIBLE)
        setTextViewTextSize(R.id.widget_clock, TypedValue.COMPLEX_UNIT_DIP, large * ratio)
        setChronometerCountDown(R.id.widget_clock, true)
        setChronometer(R.id.widget_clock, base ?: 0L, null, base != null)
        label(R.id.widget_inline, detail.takeIf { inline }, small * ratio)
        label(R.id.widget_detail, detail.takeUnless { inline }, small)
    }
}
