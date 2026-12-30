package com.mcpeyen.unofficialmilkywayidle

import com.mcpeyen.unofficialmilkywayidle.AppSettings.Theme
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
            "backToCharacters" to AppSettings::backToCharacters,
            "sound" to AppSettings::sound,
            "fight" to AppSettings::fight,
            "skills" to AppSettings::skills,
            "rewards" to AppSettings::rewards,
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
                "theme" -> Theme.entries.firstOrNull { it.id == value }?.let { theme -> SettingChange(key, theme) { it.theme = theme } }
                else -> null
            }
        }
    }
}
