package com.mcpeyen.unofficialmilkywayidle

import android.app.Application
import androidx.appcompat.app.AppCompatDelegate

class McMilkyWayIdle : Application() {
    override fun onCreate() {
        super.onCreate()
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES) // the game is dark, so the app is too
    }
}
