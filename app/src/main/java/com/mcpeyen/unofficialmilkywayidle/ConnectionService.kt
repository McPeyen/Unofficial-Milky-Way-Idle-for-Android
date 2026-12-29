package com.mcpeyen.unofficialmilkywayidle

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Opt-in background mode. It does no work of its own: a foreground service is what stops Android from
 * freezing the process, and with it the game's connection.
 */
class ConnectionService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            AppSettings(this).backgroundMode = false
            stopSelf()
            return START_NOT_STICKY
        }
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        ServiceCompat.startForeground(this, ShellAlerts.CONNECTION_ID, ShellAlerts(this).connection(), type)
        return START_NOT_STICKY
    }

    /** Swiping the app away means "close it" */
    override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()

    companion object {
        const val STOP = "com.mcpeyen.unofficialmilkywayidle.STOP_CONNECTION"

        fun sync(context: Context, wanted: Boolean) {
            val intent = Intent(context, ConnectionService::class.java)
            try {
                if (wanted) ContextCompat.startForegroundService(context, intent) else context.stopService(intent)
            } catch (e: IllegalStateException) {
                Log.w("ConnectionService", "Android did not allow the service to start from here", e)
            }
        }
    }
}
