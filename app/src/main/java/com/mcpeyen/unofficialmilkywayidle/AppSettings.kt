package com.mcpeyen.unofficialmilkywayidle

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import androidx.annotation.ColorRes
import androidx.core.content.edit
import org.json.JSONObject

/** The app's own switches. Scripts keep their settings in the page; these belong to the shell around it. */
class AppSettings(context: Context) {
    val supportsFloating = context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    private val widgets = context.getSystemService(AppWidgetManager::class.java)
    /** Not every launcher lets an app offer its widget, and the player can change to another one */
    private val canAddWidget get() = widgets?.isRequestPinAppWidgetSupported == true
    val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences("app_settings", Context.MODE_PRIVATE)

    /**
     * Mobile View: the app's own bottom bar in place of the game's sidebar, its header, chat sheet, pop-ups and landscape mode.
     * Off is Classic View, the game's own layout. Phones only: larger screens always have the game's own.
     */
    var mobileView: Boolean
        get() = prefs.getBoolean(KEY_MOBILE_VIEW, false)
        set(value) = prefs.edit {
            putBoolean(KEY_MOBILE_VIEW, value)
            putBoolean(KEY_VIEW_OFFERED, true)
        }

    /** The question which of the two views to use has been answered, on its card or in the settings */
    var viewOffered: Boolean
        get() = prefs.getBoolean(KEY_VIEW_OFFERED, false)
        set(value) = prefs.edit { putBoolean(KEY_VIEW_OFFERED, value) }

    var floating: Boolean
        get() = supportsFloating && prefs.getBoolean(KEY_FLOATING, false)
        set(value) = prefs.edit { putBoolean(KEY_FLOATING, value) }

    /** Full-screen effects for level-ups and rare drops */
    var celebrations: Boolean
        get() = prefs.getBoolean(KEY_CELEBRATIONS, true)
        set(value) = prefs.edit { putBoolean(KEY_CELEBRATIONS, value) }

    var haptics: Boolean
        get() = prefs.getBoolean(KEY_HAPTICS, true)
        set(value) = prefs.edit { putBoolean(KEY_HAPTICS, value) }

    var fightHaptics: Boolean
        get() = prefs.getBoolean(KEY_FIGHT_HAPTICS, false)
        set(value) = prefs.edit { putBoolean(KEY_FIGHT_HAPTICS, value) }

    /** With nothing left to close, Back opens the game's own page with all characters before it leaves the app */
    var backToCharacters: Boolean
        get() = prefs.getBoolean(KEY_BACK_TO_CHARACTERS, false)
        set(value) = prefs.edit { putBoolean(KEY_BACK_TO_CHARACTERS, value) }

    /** The character that was playing, so the app opens straight into the game. The game itself checks the sign-in. */
    var lastGame: String?
        get() = GameSite.addressOf(prefs.getString(KEY_LAST_GAME, null))
        set(value) = prefs.edit { putString(KEY_LAST_GAME, value) }

    var theme: Theme
        get() = Theme.entries.firstOrNull { it.id == prefs.getString(KEY_THEME, null) } ?: Theme.GAME
        set(value) = prefs.edit { putString(KEY_THEME, value.id) }

    /** What the in-page modules read at document start. SettingChange has the way back. */
    fun toPageConfig(): JSONObject = JSONObject()
        .put("mobileView", mobileView)
        .put("viewOffered", viewOffered)
        .put("floating", floating)
        .put("celebrations", celebrations)
        .put("haptics", haptics)
        .put("fightHaptics", fightHaptics)
        .put("backToCharacters", backToCharacters)
        .put("theme", theme.id)
        .put("canFloat", supportsFloating)
        .put("canAddWidget", canAddWidget)
        .put("version", BuildConfig.VERSION_NAME)

    /** [bar] colours the system bars so they run into the page; ids match assets/mods/theme.js */
    enum class Theme(val id: String, val bar: Int, @ColorRes val accent: Int) {
        GAME("game", 0xFF131C37.toInt(), R.color.accent),
        AMOLED("amoled", 0xFF000000.toInt(), R.color.text_primary),
        NEBULA("nebula", 0xFF1D1030.toInt(), R.color.violet),
        EMBER("ember", 0xFF24120F.toInt(), R.color.warning),
        JADE("jade", 0xFF0B2320.toInt(), R.color.jade),
    }

    companion object {
        const val KEY_MOBILE_VIEW = "mobile_view"
        const val KEY_VIEW_OFFERED = "view_offered"
        const val KEY_FLOATING = "floating"
        const val KEY_CELEBRATIONS = "celebrations"
        const val KEY_HAPTICS = "haptics"
        private const val KEY_FIGHT_HAPTICS = "fight_haptics"
        private const val KEY_BACK_TO_CHARACTERS = "back_to_characters"
        const val KEY_THEME = "theme"
        const val KEY_LAST_GAME = "last_game"
    }
}
