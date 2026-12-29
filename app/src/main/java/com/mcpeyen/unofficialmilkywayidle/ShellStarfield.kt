package com.mcpeyen.unofficialmilkywayidle

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.util.AttributeSet
import android.view.View
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.sin
import kotlin.random.Random

/** Stars drifting past, for the loading screen. [warp] sends them rushing outward as the game appears. */
class ShellStarfield @JvmOverloads constructor(context: Context, attrs: AttributeSet? = null) : View(context, attrs) {
    private class Star(val x: Float, val y: Float, var depth: Float, val phase: Float, val tint: Int)

    private val random = Random(7)
    private val tints = intArrayOf(0xFFFFFFFF.toInt(), 0xFFDDE2F8.toInt(), 0xFF98A7E9.toInt(), 0xFFC7B5E3.toInt())
    private val stars = List(140) {
        Star(random.nextFloat() * 2 - 1, random.nextFloat() * 2 - 1, random.nextFloat(), random.nextFloat() * 6.28f, tints[random.nextInt(tints.size)])
    }
    private val sky = Paint()
    private val glow = Paint()
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }
    private val still = !ValueAnimator.areAnimatorsEnabled()
    private var last = 0L
    private var speed = 0.035f
    private var target = 0.035f

    fun warp() { target = 1.6f }
    fun rest() { target = 0.035f; speed = target }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        if (w == 0 || h == 0) return
        sky.shader = LinearGradient(0f, 0f, 0f, h.toFloat(), 0xFF0D1226.toInt(), 0xFF1B2549.toInt(), Shader.TileMode.CLAMP)
        glow.shader = RadialGradient(w * 0.5f, h * 0.42f, h * 0.45f, 0x554357AF, 0x00131C37, Shader.TileMode.CLAMP)
    }

    override fun onDraw(canvas: Canvas) {
        val now = System.nanoTime()
        val dt = if (last == 0L) 0f else min(0.05f, (now - last) / 1e9f)
        last = now
        speed += (target - speed) * min(1f, dt * 6)
        canvas.drawPaint(sky)
        canvas.drawPaint(glow)
        val cx = width / 2f
        val cy = height * 0.42f
        val reach = hypot(cx, height - cy)
        for (star in stars) {
            if (!still) star.depth -= speed * dt
            if (star.depth <= 0.02f) star.depth += 0.98f
            val scale = 0.35f / star.depth
            val x = cx + star.x * reach * scale
            val y = cy + star.y * reach * scale
            if (x < -20 || y < -20 || x > width + 20 || y > height + 20) { star.depth = 1f; continue }
            val near = 1 - star.depth
            val twinkle = 0.7f + 0.3f * sin(now / 6e8f + star.phase)
            ink.color = star.tint
            ink.alpha = (255 * min(1f, near * 1.5f + 0.08f) * twinkle).toInt()
            ink.strokeWidth = resources.displayMetrics.density * (0.7f + near * 1.6f)
            val tail = 1 - min(0.35f, speed * 0.16f)
            canvas.drawLine(cx + (x - cx) * tail, cy + (y - cy) * tail, x, y, ink)
        }
        if (!still && isShown) postInvalidateOnAnimation() else last = 0L
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (isVisible) invalidate()
    }
}
