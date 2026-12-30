package com.mcpeyen.unofficialmilkywayidle

import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import androidx.annotation.ColorRes
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject

/** The app's own switches. Scripts keep their settings in the page; these belong to the shell around it. */
class AppSettings(context: Context) {
    val supportsFloating = context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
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

    var sound: Boolean
        get() = prefs.getBoolean(KEY_SOUND, false)
        set(value) = prefs.edit {
            putBoolean(KEY_SOUND, value)
            if (value) putBoolean(KEY_SOUND_OFFERED, true)
        }

    var soundVolume: Int
        get() = prefs.getInt(KEY_SOUND_VOLUME, 80).coerceIn(0, 100)
        set(value) = prefs.edit { putInt(KEY_SOUND_VOLUME, value.coerceIn(0, 100)) }

    var fight: Boolean
        get() = prefs.getBoolean(KEY_SOUND_FIGHT, true)
        set(value) = prefs.edit { putBoolean(KEY_SOUND_FIGHT, value) }

    var skills: Boolean
        get() = prefs.getBoolean(KEY_SOUND_SKILLS, true)
        set(value) = prefs.edit { putBoolean(KEY_SOUND_SKILLS, value) }

    var rewards: Boolean
        get() = prefs.getBoolean(KEY_SOUND_REWARDS, true)
        set(value) = prefs.edit { putBoolean(KEY_SOUND_REWARDS, value) }

    var gameStarts: Int
        get() = prefs.getInt(KEY_GAME_STARTS, 0)
        set(value) = prefs.edit { putInt(KEY_GAME_STARTS, value) }

    var soundOffered: Boolean
        get() = prefs.getBoolean(KEY_SOUND_OFFERED, false)
        set(value) = prefs.edit { putBoolean(KEY_SOUND_OFFERED, value) }

    /** Keeps the game connected in the background with a permanent notification. Strictly opt-in. */
    var backgroundMode: Boolean
        get() = prefs.getBoolean(KEY_BACKGROUND, false)
        set(value) = prefs.edit { putBoolean(KEY_BACKGROUND, value) }

    var queueAlert: Boolean
        get() = prefs.getBoolean(KEY_QUEUE_ALERT, true)
        set(value) = prefs.edit { putBoolean(KEY_QUEUE_ALERT, value) }

    var offlineAlert: Boolean
        get() = prefs.getBoolean(KEY_OFFLINE_ALERT, true)
        set(value) = prefs.edit { putBoolean(KEY_OFFLINE_ALERT, value) }

    var offlineLead: Int
        get() = prefs.getInt(KEY_OFFLINE_LEAD, 0).takeIf { it in OFFLINE_LEADS } ?: 0
        set(value) = prefs.edit { putInt(KEY_OFFLINE_LEAD, value) }

    /** The character that was playing, so the app opens straight into the game. The game itself checks the sign-in. */
    var lastGame: String?
        get() = prefs.getString(KEY_LAST_GAME, null)
        set(value) = prefs.edit { putString(KEY_LAST_GAME, value) }

    var theme: Theme
        get() = Theme.entries.firstOrNull { it.id == prefs.getString(KEY_THEME, null) } ?: Theme.GAME
        set(value) = prefs.edit { putString(KEY_THEME, value.id) }

    /** What to be told about while the game is out of sight */
    var alerts: Set<Alert>
        get() {
            val keys = prefs.getStringSet(KEY_ALERTS, null) ?: return Alert.entries.filterTo(mutableSetOf()) { it.isDefault }
            return Alert.entries.filterTo(mutableSetOf()) { it.key in keys }
        }
        set(value) = prefs.edit { putStringSet(KEY_ALERTS, value.mapTo(mutableSetOf()) { it.key }) }

    /** Android shows its notification question only so often, so it is asked once and then left to the settings */
    var askedForNotifications: Boolean
        get() = prefs.getBoolean(KEY_ASKED, false)
        set(value) = prefs.edit { putBoolean(KEY_ASKED, value) }

    /** What the in-page modules read at document start. SettingChange has the way back. */
    fun toPageConfig(): JSONObject = JSONObject()
        .put("mobileView", mobileView)
        .put("viewOffered", viewOffered)
        .put("floating", floating)
        .put("celebrations", celebrations)
        .put("localFinish", queueAlert && !backgroundMode)
        .put("haptics", haptics)
        .put("fightHaptics", fightHaptics)
        .put("sound", sound)
        .put("soundVolume", soundVolume)
        .put("fight", fight)
        .put("skills", skills)
        .put("rewards", rewards)
        .put("theme", theme.id)
        .put("alerts", JSONArray(alerts.map { it.key }))
        .put("background", backgroundMode)
        .put("queueAlert", queueAlert)
        .put("offlineAlert", offlineAlert)
        .put("offlineLead", offlineLead)
        .put("canFloat", supportsFloating)
        .put("version", BuildConfig.VERSION_NAME)

    /** The keys are the game's own names for its notification settings, except the last */
    enum class Alert(val key: String, val isDefault: Boolean) {
        IDLE("notifyIdle", true),
        WHISPER("notifyWhisper", true),
        MARKET("notifyMarketFilled", true),
        PARTY("notifyParty", true),
        LEVEL("notifySkillLevelUp", false),
        ACHIEVEMENT("notifyAchievement", false),
        RARE("rareFind", false),
    }

    /** [bar] colours the system bars so they run into the page; ids match assets/mods/theme.js */
    enum class Theme(val id: String, val bar: Int, @ColorRes val accent: Int) {
        GAME("game", 0xFF131C37.toInt(), R.color.accent),
        AMOLED("amoled", 0xFF000000.toInt(), R.color.text_primary),
        NEBULA("nebula", 0xFF1D1030.toInt(), R.color.violet),
        EMBER("ember", 0xFF24120F.toInt(), R.color.warning),
        JADE("jade", 0xFF0B2320.toInt(), R.color.jade),
    }

    companion object {
        /** Minutes before the offline limit */
        val OFFLINE_LEADS = setOf(0, 15, 60)
        const val KEY_MOBILE_VIEW = "mobile_view"
        const val KEY_VIEW_OFFERED = "view_offered"
        const val KEY_FLOATING = "floating"
        const val KEY_CELEBRATIONS = "celebrations"
        const val KEY_HAPTICS = "haptics"
        const val KEY_SOUND = "sound"
        const val KEY_SOUND_OFFERED = "sound_offered"
        const val KEY_GAME_STARTS = "game_starts"
        private const val KEY_FIGHT_HAPTICS = "fight_haptics"
        private const val KEY_SOUND_VOLUME = "sound_volume"
        private const val KEY_SOUND_FIGHT = "sound_fight"
        private const val KEY_SOUND_SKILLS = "sound_skills"
        private const val KEY_SOUND_REWARDS = "sound_rewards"
        const val KEY_BACKGROUND = "background_mode"
        const val KEY_QUEUE_ALERT = "queue_alert"
        const val KEY_OFFLINE_ALERT = "offline_alert"
        const val KEY_OFFLINE_LEAD = "offline_lead"
        const val KEY_THEME = "theme"
        const val KEY_LAST_GAME = "last_game"
        const val KEY_ASKED = "asked_for_notifications"
        private const val KEY_ALERTS = "alerts"
    }
}
