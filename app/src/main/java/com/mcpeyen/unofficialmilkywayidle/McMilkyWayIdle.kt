package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.app.Application
import android.content.SharedPreferences
import android.os.Bundle
import androidx.appcompat.app.AppCompatDelegate

class McMilkyWayIdle : Application() {
    private var started = 0
    /** Watching the small window is not looking at the app: reminders and whispers still have to arrive */
    var floating = false
    val visible get() = started > 0 && !floating
    private val alarms by lazy { QueueAlarms(this) }
    private val onSetting = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        when (key) {
            AppSettings.KEY_QUEUE_ALERT, AppSettings.KEY_OFFLINE_ALERT,
            AppSettings.KEY_OFFLINE_LEAD, AppSettings.KEY_BACKGROUND -> alarms.refresh()
        }
    }

    override fun onCreate() {
        super.onCreate()
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES) // the game is dark, so the app is too
        AppSettings(this).prefs.registerOnSharedPreferenceChangeListener(onSetting)
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) {
                if (++started == 1) alarms.refresh()
            }
            override fun onActivityStopped(activity: Activity) {
                if (--started == 0) alarms.refresh()
            }
            override fun onActivityCreated(activity: Activity, state: Bundle?) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })
    }
}
