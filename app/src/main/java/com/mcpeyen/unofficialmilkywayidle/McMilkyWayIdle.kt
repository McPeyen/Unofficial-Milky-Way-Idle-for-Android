package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.app.Application
import android.content.SharedPreferences
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.WebView
import androidx.appcompat.app.AppCompatDelegate
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * Web pages only run while a screen of the app is up. The small floating window is one: Android pauses its activity, but
 * does not stop it. The timers of all pages stop together, so no single screen can decide this.
 */
internal class RunningPages<S, P>(private val run: (pages: Collection<P>, on: Boolean) -> Unit) {
    private val screens = mutableSetOf<S>()
    private val pages = mutableSetOf<P>()
    val all: Collection<P> get() = pages

    fun start(screen: S) { if (screens.add(screen) && screens.size == 1) run(pages, true) }
    fun stop(screen: S) { if (screens.remove(screen) && screens.isEmpty()) run(pages, false) }

    /** Before the first screen is up there is nothing to do: that will start this page as well */
    fun add(page: P) {
        pages += page
        if (screens.isNotEmpty()) run(listOf(page), true)
    }
    fun remove(page: P) { pages -= page }
}

/**
 * Does something once nobody has been here for a minute. Android can freeze the app meanwhile, and wakes it up when the
 * player comes back: whatever is late gives them a moment to arrive.
 */
internal class Absence(private val now: () -> Long, private val later: (Runnable, Long) -> Unit, private val forget: (Runnable) -> Unit, private val act: () -> Unit) {
    private var due = 0L
    private var isOver = false
    private val end = object : Runnable {
        override fun run() {
            if (now() > due + LATE) { waitFor(MOMENT); return }
            isOver = true
            act()
        }
    }

    private fun waitFor(ms: Long) {
        due = now() + ms
        later(end, ms)
    }

    fun begin() = waitFor(MINUTE)
    fun end() {
        isOver = false
        forget(end)
    }

    /** For a page that has only just arrived: it missed the end of the minute */
    fun again() { if (isOver) act() }

    companion object {
        const val MINUTE = 60_000L
        const val MOMENT = 5_000L
        const val LATE = 500L // more than a busy phone takes
    }
}

class McMilkyWayIdle : Application() {
    internal val pages: RunningPages<Activity, WebView> = RunningPages { pages, on ->
        for (page in pages) {
            if (on) page.onResume() else page.onPause()
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO)) WebViewCompat.setAudioMuted(page, !on)
        }
        pages.firstOrNull()?.let { if (on) it.resumeTimers() else it.pauseTimers() } // for every page of the app
        if (on) absence.end() else absence.begin()
    }
    private val main = Handler(Looper.getMainLooper())
    /** The game's messages go on arriving while its page rests, so its connection has to go as well */
    internal val absence: Absence = Absence(SystemClock::elapsedRealtime, { what, ms -> main.postDelayed(what, ms) }, main::removeCallbacks) {
        for (page in pages.all) page.evaluateJavascript("window.__mwiApp&&window.__mwiApp.rest()", null)
    }

    internal val home by lazy { HomeScreen(this) }

    // A field, because the preferences only hold on to it weakly
    private val onSetting = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == AppSettings.KEY_THEME) home.refresh()
    }

    override fun onCreate() {
        super.onCreate()
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES) // the game is dark, so the app is too
        AppSettings(this).prefs.registerOnSharedPreferenceChangeListener(onSetting)
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) = pages.start(activity)
            override fun onActivityStopped(activity: Activity) = pages.stop(activity)
            override fun onActivityCreated(activity: Activity, state: Bundle?) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }
}
