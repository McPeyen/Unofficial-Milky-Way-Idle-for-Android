package com.mcpeyen.unofficialmilkywayidle

import com.mcpeyen.unofficialmilkywayidle.AppSettings.Alert
import com.mcpeyen.unofficialmilkywayidle.AppSettings.Theme
import org.json.JSONArray
import org.json.JSONObject

/**
 * One change that the App tab on the game's Settings page asks for (assets/mods/settings.js). The user's scripts share that
 * page and can ask as well. So this list only has what is harmless and easily seen and undone, and nothing passes but
 * the values the tab itself has to offer.
 */
internal class SettingChange private constructor(val key: String, val value: Any, private val store: (AppSettings) -> Unit) {
    fun applyTo(settings: AppSettings) = store(settings)

    companion object {
        private val SWITCHES = mapOf(
            "mobileView" to AppSettings::mobileView,
            "floating" to AppSettings::floating,
            "celebrations" to AppSettings::celebrations,
            "haptics" to AppSettings::haptics,
            "fightHaptics" to AppSettings::fightHaptics,
            "sound" to AppSettings::sound,
            "fight" to AppSettings::fight,
            "skills" to AppSettings::skills,
            "rewards" to AppSettings::rewards,
            "background" to AppSettings::backgroundMode,
            "queueAlert" to AppSettings::queueAlert,
            "offlineAlert" to AppSettings::offlineAlert,
        )

        /** Null for an unknown key, and for a value of another type or out of range */
        fun parse(message: JSONObject): SettingChange? {
            val key = message.opt("key") as? String ?: return null
            val value = message.opt("value")
            SWITCHES[key]?.let { switch ->
                return (value as? Boolean)?.let { isOn -> SettingChange(key, isOn) { switch.set(it, isOn) } }
            }
            return when (key) {
                "soundVolume" -> (value as? Int)?.takeIf { it in 0..100 }?.let { volume -> SettingChange(key, volume) { it.soundVolume = volume } }
                "offlineLead" -> (value as? Int)?.takeIf { it in AppSettings.OFFLINE_LEADS }?.let { lead -> SettingChange(key, lead) { it.offlineLead = lead } }
                "theme" -> Theme.entries.firstOrNull { it.id == value }?.let { theme -> SettingChange(key, theme) { it.theme = theme } }
                "alerts" -> (value as? JSONArray)?.let(::alerts)?.let { picked -> SettingChange(key, picked) { it.alerts = picked } }
                else -> null
            }
        }

        /** Null as soon as one of them is unknown */
        private fun alerts(keys: JSONArray): Set<Alert>? =
            (0 until keys.length()).mapTo(mutableSetOf()) { n -> Alert.entries.firstOrNull { it.key == keys.opt(n) } ?: return null }
    }
}
