package com.mcpeyen.unofficialmilkywayidle

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.BroadcastReceiver
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import androidx.core.content.ContextCompat

/**
 * Debug builds only. Lets tools/bench/phone.mjs turn the game and keep the screen on without touching the phone's
 * settings. A provider, because Android creates those before anything else. Only the shell may send the broadcast.
 */
class BenchHook : ContentProvider() {
    private var activity: Activity? = null

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val screen = activity ?: return
            when (intent.getStringExtra("turn")) {
                "land" -> screen.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                "phone" -> screen.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                "free" -> screen.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            if (intent.getBooleanExtra("awake", false)) screen.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onCreate(): Boolean {
        val app = context?.applicationContext as? Application ?: return false
        app.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(created: Activity, state: Bundle?) { if (created is MainActivity) activity = created }
            override fun onActivityDestroyed(gone: Activity) { if (gone === activity) activity = null }
            override fun onActivityStarted(activity: Activity) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
        })
        val filter = IntentFilter("com.mcpeyen.unofficialmilkywayidle.BENCH")
        ContextCompat.registerReceiver(app, receiver, filter, Manifest.permission.DUMP, null, ContextCompat.RECEIVER_EXPORTED)
        return true
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, order: String?) = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
}
