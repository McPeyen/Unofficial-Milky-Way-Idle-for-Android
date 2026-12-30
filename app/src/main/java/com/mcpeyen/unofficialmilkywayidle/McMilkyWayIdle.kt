package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.app.Application
import android.content.SharedPreferences
import android.os.Bundle
import androidx.appcompat.app.AppCompatDelegate

/** The screens of the app that are up. A small window is not one to look at: reminders and whispers still have to arrive. */
internal class OpenScreens<T>(private val isSmall: (T) -> Boolean) {
    private val started = mutableSetOf<T>()
    val visible get() = started.any { !isSmall(it) }

    /** Each tells whether that changed anything for somebody who looks at the phone */
    fun start(screen: T) = change { started += screen }
    fun stop(screen: T) = change { started -= screen }

    private fun change(what: () -> Unit): Boolean {
        val before = visible
        what()
        return visible != before
    }
}

class McMilkyWayIdle : Application() {
    private val screens = OpenScreens<Activity> { it is MainActivity && it.isInPictureInPictureMode }
    val visible get() = screens.visible
    private val alarms by lazy { QueueAlarms(this) }
    private val onSetting = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        when (key) {
            AppSettings.KEY_QUEUE_ALERT, AppSettings.KEY_OFFLINE_ALERT,
            AppSettings.KEY_OFFLINE_LEAD, AppSettings.KEY_BACKGROUND,
            AppSettings.KEY_THEME -> alarms.refresh() // this also draws the widget
        }
    }

    override fun onCreate() {
        super.onCreate()
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES) // the game is dark, so the app is too
        AppSettings(this).prefs.registerOnSharedPreferenceChangeListener(onSetting)
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) {
                if (screens.start(activity)) alarms.refresh()
            }
            override fun onActivityStopped(activity: Activity) {
                if (screens.stop(activity)) alarms.refresh()
            }
            override fun onActivityCreated(activity: Activity, state: Bundle?) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }
}
