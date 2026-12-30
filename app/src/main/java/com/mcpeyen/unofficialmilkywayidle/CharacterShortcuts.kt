package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.net.Uri
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.createBitmap
import androidx.core.graphics.drawable.IconCompat

/** What a long press on the launcher icon offers: the characters, and a way out when a script breaks the game */
internal object CharacterShortcuts {
    private const val SEEN = 4 // most launchers show no more, whatever they take

    fun publish(context: Context) {
        val store = CharacterStore(context)
        val characters = store.read()
        fun shortcut(id: String, label: String, icon: IconCompat, intent: Intent) =
            ShortcutInfoCompat.Builder(context, id).setShortLabel(label).setIcon(icon).setIntent(intent).build()
        val players = characters.list.map {
            val icon = CharacterPicture.icon(context, it, store.portrait(it))
            // An icon the player has put on the home screen keeps its id, and another site has other characters under the same numbers
            shortcut("character_${Uri.parse(characters.origin).host}_${it.id}", it.name, IconCompat.createWithAdaptiveBitmap(icon), CharacterTiles.open(context, characters.origin, it))
        }
        val own = IconCompat.createWithResource(context, R.mipmap.ic_launcher)
        val withoutScripts = shortcut("without_scripts", context.getString(R.string.shell_without_scripts), own,
            Intent(context, MainActivity::class.java).setAction(MainActivity.ACTION_WITHOUT_SCRIPTS))
        val scripts = shortcut("scripts", context.getString(R.string.shell_scripts), own,
            Intent(context, ScriptManagerActivity::class.java).setAction(Intent.ACTION_VIEW))
        val most = ShortcutManagerCompat.getMaxShortcutCountPerActivity(context)
        ShortcutManagerCompat.setDynamicShortcuts(context, thatFit(most, players, withoutScripts, scripts))
    }

    /** The list of scripts can also be opened in the game. The start without them cannot, so that one is always among those seen. */
    fun <T> thatFit(most: Int, characters: List<T>, withoutScripts: T, scripts: T): List<T> {
        val first = characters.take((minOf(most, SEEN) - 1).coerceAtLeast(0))
        return (first + withoutScripts + characters.drop(first.size) + scripts).take(most.coerceAtLeast(1))
    }
}

/** Portraits as they show on the home screen. Without one there is the first letter of the name on a disc. */
internal object CharacterPicture {
    private const val SIDE = 192f

    fun tile(one: GameCharacter, art: Bitmap?, backing: Int, accent: Int): Bitmap {
        val picture = createBitmap(SIDE.toInt(), SIDE.toInt())
        val canvas = Canvas(picture)
        val all = RectF(0f, 0f, SIDE, SIDE)
        if (art == null) canvas.disc(all, one, accent) else {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply { color = backing }
            canvas.drawRoundRect(all, SIDE / 5, SIDE / 5, paint)
            paint.color = Color.BLACK // its opacity counts for the picture as well
            paint.shader = BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
                .apply { setLocalMatrix(Matrix().apply { setScale(SIDE / art.width, SIDE / art.height) }) }
            canvas.drawRoundRect(all, SIDE / 5, SIDE / 5, paint)
        }
        return picture
    }

    /** The launcher cuts its own shape out of the middle 72 of 108 dp */
    fun icon(context: Context, one: GameCharacter, art: Bitmap?): Bitmap {
        val side = 108 * context.resources.displayMetrics.density
        val picture = createBitmap(side.toInt(), side.toInt())
        val canvas = Canvas(picture)
        canvas.drawColor(context.getColor(R.color.shell_navy))
        val inset = side * (if (art == null) 26 else 21) / 108
        val middle = RectF(inset, inset, side - inset, side - inset)
        if (art == null) canvas.disc(middle, one, context.getColor(R.color.accent))
        else canvas.drawBitmap(art, null, middle, Paint(Paint.FILTER_BITMAP_FLAG))
        return picture
    }

    private fun Canvas.disc(at: RectF, one: GameCharacter, accent: Int) {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = accent
            textAlign = Paint.Align.CENTER
            textSize = at.width() * 0.55f
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        }
        drawCircle(at.centerX(), at.centerY(), at.width() / 2, paint)
        paint.color = Color.BLACK
        val letter = String(Character.toChars(one.name.codePointAt(0))).uppercase()
        drawText(letter, at.centerX(), at.centerY() - (paint.ascent() + paint.descent()) / 2, paint)
    }
}
