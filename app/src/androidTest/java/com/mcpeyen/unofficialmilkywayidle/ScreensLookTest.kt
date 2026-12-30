package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.inspector.WindowInspector
import android.view.inputmethod.InputMethodManager
import android.webkit.WebView
import android.widget.AbsListView
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.widget.NestedScrollView
import androidx.fragment.app.DialogFragment
import androidx.recyclerview.widget.RecyclerView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.material.textfield.TextInputLayout
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Opens the app's own screens upright and on the side, with small and large text, and saves a picture of each in
 * files/screens. Fails when a text or button is cut off, sits under a system bar, is too small to tap or has no name.
 */
@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 29)
class ScreensLookTest {
    /** [width] in dp makes the phone narrower than it is, by drawing everything larger */
    private class Look(val name: String, val isWide: Boolean, val font: Float, val width: Int? = null)

    private val looks = listOf(
        Look("up-1.0", false, 1f), Look("up-320dp-1.3", false, 1.3f, 320), Look("up-2.0", false, 2f),
        Look("side-1.0", true, 1f), Look("side-1.3", true, 1.3f), Look("side-2.0", true, 2f),
    )
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context: Context = instrumentation.targetContext
    private val app = context.applicationContext as Application
    private val scripts = ScriptRepository.get(context)
    private val folder = File(context.filesDir, "screens")
    private val writer = Executors.newSingleThreadExecutor()
    private val faults = linkedSetOf<String>()
    private val added = mutableListOf<String>()
    private var look = looks[0]
    private val ownDensity = context.resources.configuration.densityDpi
    private val ownFont = context.resources.configuration.fontScale

    // The phone's own settings stay as they are; only the activities under test see another font size and width
    private val dresser = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityPreCreated(activity: Activity, state: Bundle?) {
            activity.setShowWhenLocked(true)
            activity.setTurnScreenOn(true)
            activity.requestedOrientation =
                if (look.isWide) ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            val own = Configuration(activity.resources.configuration)
            own.fontScale = look.font
            own.densityDpi = look.width?.let { activity.resources.displayMetrics.widthPixels * 160 / it } ?: ownDensity
            @Suppress("DEPRECATION")
            activity.resources.updateConfiguration(own, null)
        }

        override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
        override fun onActivityStarted(activity: Activity) = Unit
        override fun onActivityResumed(activity: Activity) = Unit
        override fun onActivityPaused(activity: Activity) = Unit
        override fun onActivityStopped(activity: Activity) = Unit
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
        override fun onActivityDestroyed(activity: Activity) = Unit
    }

    @Before fun start() {
        app.registerActivityLifecycleCallbacks(dresser)
        for (name in listOf("Market prices", "A script with quite a long name that tells all it does")) {
            val code = "// ==UserScript==\n// @name $name\n// @version 1.2\n// ==/UserScript==\n" + "console.log('milk', 1, 2, 3);\n".repeat(40)
            added += (runBlocking { scripts.addCustom(name, code) } as ScriptResult.Ok).script.filename
        }
    }

    @After fun stop() {
        app.unregisterActivityLifecycleCallbacks(dresser)
        // Android shares resources between activities, so the last look would otherwise reach the next test
        for (shared in setOf(context.resources, app.resources)) {
            val own = Configuration(shared.configuration).apply { fontScale = ownFont; densityDpi = ownDensity }
            @Suppress("DEPRECATION")
            shared.updateConfiguration(own, null)
        }
        for (filename in added) runBlocking { scripts.remove(filename) }
        writer.shutdown()
        writer.awaitTermination(30, TimeUnit.SECONDS)
    }

    @Test fun everyScreenShowsEverything() {
        folder.deleteRecursively()
        folder.mkdirs()
        for (next in looks) {
            look = next
            scriptScreens()
            editorScreens()
            settingsScreens()
            on<SiteActivity>(SiteActivity.intent(context, "https://localhost/")) { screen ->
                screen.onActivity { it.findViewById<TextView>(R.id.site_title).text = "Milky Way Idle scripts and tools on a site with a long title" }
                snap("site", mayEndEarly = setOf(R.id.site_title))
            }
        }
        assertTrue(faults.joinToString("\n"), faults.isEmpty())
    }

    private fun scriptScreens() = on<ScriptManagerActivity>(Intent(context, ScriptManagerActivity::class.java)) { screen ->
        until { screen.get { findViewById<RecyclerView>(R.id.script_list).childCount > 0 } }
        snap("scripts")
        runBlocking { scripts.setEnabled(added[0], !scripts.all().first { it.filename == added[0] }.isEnabled) }
        until { screen.get { findViewById<View>(R.id.reload_bar).isVisible } }
        snap("scripts-reload")
        screen.onActivity {
            it.findViewById<View>(R.id.script_list).isVisible = false
            it.findViewById<View>(R.id.empty_state).isVisible = true
        }
        snap("scripts-empty")
        screen.sheet("add", R.id.link_field) { AddScriptSheet().showOnce(supportFragmentManager) }
        screen.sheet("actions") { ScriptActionsSheet.create(added[1]).showOnce(supportFragmentManager) }
        screen.sheet("install") {
            AddFileDialog.create(Uri.parse("content://nobody/a-script-with-a-long-name.user.js")).showNow(supportFragmentManager, null)
        }
    }

    private fun editorScreens() {
        on<ScriptEditorActivity>(ScriptEditorActivity.intent(context, added[1])) { screen ->
            until { screen.get { findViewById<View>(R.id.editor_body).isVisible } }
            snap("editor")
            withKeyboard(R.id.code_field) {
                snap("editor-keyboard")
                val lines = screen.get { visible(findViewById(R.id.code_field)).height() / findViewById<TextView>(R.id.code_field).lineHeight }
                if (lines < 3) faults += "${look.name} editor-keyboard: room for $lines lines of code"
            }
            screen.sheet("discard") { DiscardChangesDialog().showNow(supportFragmentManager, null) }
        }
        on<ScriptEditorActivity>(Intent(context, ScriptEditorActivity::class.java)) { screen ->
            until { screen.get { findViewById<View>(R.id.editor_body).isVisible } }
            screen.onActivity { it.findViewById<View>(R.id.save_button).performClick() }
            snap("editor-new")
        }
    }

    private fun settingsScreens() = on<AppSettingsActivity>(Intent(context, AppSettingsActivity::class.java)) { screen ->
        snap("settings")
        screen.onActivity { save("settings-all", picture((it.findViewById<ViewGroup>(R.id.settings_scroll)).getChildAt(0))) }
        screen.onActivity { it.findViewById<NestedScrollView>(R.id.settings_scroll).run { scrollTo(0, getChildAt(0).height) } }
        snap("settings-end")
        screen.sheet("alerts") { findViewById<View>(R.id.alerts_picker).performClick() }
        screen.sheet("offline-lead") { findViewById<View>(R.id.offline_lead_picker).performClick() }

        // The loading screen without the game behind it
        lateinit var overlay: ShellOverlay
        screen.onActivity {
            it.setContentView(R.layout.activity_main)
            overlay = ShellOverlay(it.findViewById(R.id.shell_overlay))
            overlay.fit(insets(it.window.decorView))
            overlay.loading(R.string.shell_loading_scripts)
        }
        snap("overlay")
        screen.onActivity {
            overlay.problem(it.getString(R.string.shell_slow), R.string.shell_show_page to {}, R.string.shell_without_scripts to {}, busy = true)
        }
        snap("overlay-slow")
        screen.onActivity {
            overlay.problem(it.getString(R.string.shell_server_error, 503), R.string.shell_retry to {}, R.string.shell_scripts to {})
        }
        snap("overlay-problem")
    }

    @Test fun textAndPlaceSurviveTurningThePhone() {
        look = looks[0]
        on<ScriptManagerActivity>(Intent(context, ScriptManagerActivity::class.java)) { screen ->
            screen.onActivity {
                AddScriptSheet().showOnce(it.supportFragmentManager)
                it.dialog().requireView().findViewById<EditText>(R.id.link_field).setText("https://example.com/half")
                it.dialog().requireView().findViewById<EditText>(R.id.name_field).setText("Half a na")
            }
            screen.turn()
            screen.onActivity {
                val view = it.dialog().requireView()
                assertEquals("https://example.com/half", view.findViewById<EditText>(R.id.link_field).text.toString())
                assertEquals("Half a na", view.findViewById<EditText>(R.id.name_field).text.toString())
            }
        }
        on<ScriptEditorActivity>(Intent(context, ScriptEditorActivity::class.java)) { screen ->
            until { screen.get { findViewById<View>(R.id.editor_body).isVisible } }
            screen.onActivity {
                it.findViewById<EditText>(R.id.name_field).setText("Mine")
                it.findViewById<EditText>(R.id.code_field).setText("let half =")
                it.onBackPressedDispatcher.onBackPressed()
            }
            screen.turn()
            until { screen.get { findViewById<View>(R.id.editor_body).isVisible } }
            screen.onActivity {
                assertTrue(it.dialog() is DiscardChangesDialog)
                assertEquals("Mine", it.findViewById<EditText>(R.id.name_field).text.toString())
                assertEquals("let half =", it.findViewById<EditText>(R.id.code_field).text.toString())
            }
        }
        on<AppSettingsActivity>(Intent(context, AppSettingsActivity::class.java)) { screen ->
            val before = AppSettings(context).alerts
            screen.onActivity {
                it.findViewById<View>(R.id.settings_scroll).scrollTo(0, 700)
                it.findViewById<View>(R.id.alerts_picker).performClick()
            }
            settle()
            screen.onActivity {
                val list = (it.dialog().requireDialog() as AlertDialog).listView
                list.performItemClick(list.getChildAt(0), 0, 0) // going idle, on at first
            }
            screen.turn()
            screen.onActivity {
                assertEquals(700, it.findViewById<View>(R.id.settings_scroll).scrollY)
                val list = (it.dialog().requireDialog() as AlertDialog).listView
                assertEquals(AppSettings.Alert.IDLE !in before, list.isItemChecked(0))
            }
            assertEquals(before, AppSettings(context).alerts)
        }
    }

    // ── tools ──

    private fun <A : AppCompatActivity> on(intent: Intent, action: (ActivityScenario<A>) -> Unit) =
        ActivityScenario.launch<A>(intent).use { screen ->
            screen.awaitLook()
            action(screen)
        }

    private fun <A : Activity, T> ActivityScenario<A>.get(read: A.() -> T): T {
        var value: T? = null
        onActivity { value = it.read() }
        @Suppress("UNCHECKED_CAST")
        return value as T
    }

    private fun <A : AppCompatActivity> ActivityScenario<A>.turn() {
        look = looks.first { it.isWide != look.isWide }
        recreate()
        awaitLook()
        settle()
    }

    private fun <A : AppCompatActivity> ActivityScenario<A>.awaitLook() = until {
        get { resources.displayMetrics.run { widthPixels > heightPixels } == look.isWide && window.decorView.isLaidOut }
    }

    private fun AppCompatActivity.dialog() = supportFragmentManager.fragments.filterIsInstance<DialogFragment>().last()

    /** Opens a sheet or dialog, looks at it, also with the keyboard open for [field], and closes it */
    private fun <A : AppCompatActivity> ActivityScenario<A>.sheet(name: String, field: Int? = null, open: A.() -> Unit) {
        onActivity { it.open() }
        snap(name)
        if (field != null) withKeyboard(field) { snap("$name-keyboard") }
        onActivity { it.dialog().dismissNow() }
    }

    private fun until(condition: () -> Boolean) {
        val end = System.currentTimeMillis() + 5_000
        while (!condition()) {
            assertTrue("Waited too long", System.currentTimeMillis() < end)
            Thread.sleep(30)
        }
    }

    private fun settle() {
        instrumentation.waitForIdleSync()
        Thread.sleep(120)
        instrumentation.waitForIdleSync()
    }

    private fun windows() = WindowInspector.getGlobalWindowViews().filter { it.windowVisibility == View.VISIBLE && it.isShown }

    private fun insets(view: View): Insets = ViewCompat.getRootWindowInsets(view)
        ?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
        ?: Insets.NONE

    /** With the phone's own keyboard open for this field of the top window */
    private fun withKeyboard(field: Int, action: () -> Unit) {
        settle()
        val keyboard = context.getSystemService(InputMethodManager::class.java)
        fun view() = windows().last().findViewById<View>(field)
        fun isOpen() = read { ViewCompat.getRootWindowInsets(view())?.isVisible(WindowInsetsCompat.Type.ime()) == true }
        until {
            instrumentation.runOnMainSync { view().run { requestFocus(); keyboard.showSoftInput(this, 0) } }
            Thread.sleep(150)
            isOpen()
        }
        Thread.sleep(250)
        action()
        instrumentation.runOnMainSync { keyboard.hideSoftInputFromWindow(view().windowToken, 0) }
        until { !isOpen() }
    }

    private fun <T> read(action: () -> T): T {
        var value: T? = null
        instrumentation.runOnMainSync { value = action() }
        @Suppress("UNCHECKED_CAST")
        return value as T
    }

    private fun snap(name: String, mayEndEarly: Set<Int> = emptySet()) {
        settle()
        instrumentation.runOnMainSync {
            val shown = windows()
            val metrics = shown.first().rootView
            val bitmap = Bitmap.createBitmap(metrics.width / 2, metrics.height / 2, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap).apply { scale(0.5f, 0.5f) }
            for ((n, window) in shown.withIndex()) {
                if (n > 0) canvas.drawColor(0x99000000.toInt())
                val at = IntArray(2).also(window::getLocationOnScreen)
                canvas.save()
                canvas.translate(at[0].toFloat(), at[1].toFloat())
                window.draw(canvas)
                canvas.restore()
            }
            val bars = insets(shown.last())
            val tint = Paint().apply { color = 0x44FF5555 }
            val (w, h) = metrics.width.toFloat() to metrics.height.toFloat()
            canvas.drawRect(0f, 0f, w, bars.top.toFloat(), tint)
            canvas.drawRect(0f, h - bars.bottom, w, h, tint)
            canvas.drawRect(0f, 0f, bars.left.toFloat(), h, tint)
            canvas.drawRect(w - bars.right, 0f, w, h, tint)
            save(name, bitmap)

            val free = Rect(bars.left, bars.top, metrics.width - bars.right, metrics.height - bars.bottom)
            every(shown.last()) { view -> look(view, free, mayEndEarly)?.let { faults += "${look.name} $name: $it, ${label(view)}" } }
        }
    }

    private fun picture(view: View): Bitmap =
        Bitmap.createBitmap(view.width / 2, view.height / 2, Bitmap.Config.ARGB_8888).also {
            Canvas(it).apply { drawColor(Color.rgb(19, 28, 55)); scale(0.5f, 0.5f); view.draw(this) }
        }

    private fun save(name: String, bitmap: Bitmap) {
        val file = File(folder, "${look.name}-$name.png")
        writer.execute { file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) } }
    }

    private fun every(view: View, action: (View) -> Unit) {
        if (view.visibility != View.VISIBLE || view is WebView) return
        if (view.width > 0 && view.height > 0) action(view)
        if (view is ViewGroup) for (n in 0 until view.childCount) every(view.getChildAt(n), action)
    }

    /** What is wrong with this view, or null */
    private fun look(view: View, free: Rect, mayEndEarly: Set<Int>): String? {
        val density = view.resources.displayMetrics.density
        val isControl = view.isClickable && view.isEnabled && view.id != com.google.android.material.R.id.touch_outside
        if (view is TextView && view !is EditText && view.text.isNotEmpty()) textFault(view, mayEndEarly)?.let { return it }
        if (isControl) {
            if (minOf(view.width, view.height) < 47.5f * density) return "only ${(view.width / density).toInt()} x ${(view.height / density).toInt()} dp"
            if (nameOf(view).isBlank()) return "no name for screen readers"
        }
        if (!isControl && !(view is TextView && view.text.isNotEmpty())) return null

        val place = Rect(0, 0, view.width, view.height)
        var child = view
        while (true) {
            val parent = child.parent as? ViewGroup ?: break
            place.offset(child.left + child.translationX.toInt() - parent.scrollX, child.top + child.translationY.toInt() - parent.scrollY)
            val sideways = parent is HorizontalScrollView
            val upright = parent is NestedScrollView || parent is AbsListView || parent is RecyclerView
            if (!sideways && (place.left < -1 || place.right > parent.width + 1)) return "cut off at the side"
            if (!upright && !sideways && (place.top < -1 || place.bottom > parent.height + 1)) return "cut off in height"
            if (sideways || upright) return null
            child = parent
        }
        val at = IntArray(2).also(view::getLocationOnScreen)
        place.offsetTo(at[0], at[1])
        // A sheet or the page itself may run under the bars, what is on it may not
        val isBackground = view is ViewGroup && place.width() >= free.width() - 1
        return if (isBackground || free.contains(place)) null else "under a system bar or past the edge"
    }

    private fun textFault(view: TextView, mayEndEarly: Set<Int>): String? {
        val layout = view.layout ?: return null
        val width = view.width - view.compoundPaddingLeft - view.compoundPaddingRight
        val height = view.height - view.compoundPaddingTop - view.compoundPaddingBottom
        val text = layout.text
        if (view.id in mayEndEarly) return null
        for (line in 0 until layout.lineCount) {
            if (layout.getEllipsisCount(line) > 0) return "text ends early"
            if (layout.getLineMax(line) > width + 2) return "text wider than its place"
            val end = layout.getLineEnd(line)
            if (end in 1 until text.length && text[end - 1].isLetterOrDigit() && text[end].isLetterOrDigit()) return "broken word"
        }
        return if (layout.height > height + 2) "text higher than its place" else null
    }

    private fun nameOf(view: View): String {
        view.contentDescription?.let { return it.toString() }
        if (view is TextView && !view.text.isNullOrEmpty()) return view.text.toString()
        if (view is EditText) {
            val outer = generateSequence(view.parent) { it.parent }.filterIsInstance<TextInputLayout>().firstOrNull()
            return (view.hint ?: outer?.hint ?: "").toString()
        }
        return if (view is ViewGroup) (0 until view.childCount).joinToString(" ") { nameOf(view.getChildAt(it)) }.trim() else ""
    }

    private fun label(view: View): String {
        val id = if (view.id > 0) runCatching { view.resources.getResourceEntryName(view.id) }.getOrNull() else null
        return "${view.javaClass.simpleName} ${id.orEmpty()} \"${nameOf(view).take(40)}\""
    }

    private fun visible(view: View) = Rect().also(view::getGlobalVisibleRect)
}
