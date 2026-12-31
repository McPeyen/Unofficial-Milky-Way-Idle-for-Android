package com.mcpeyen.unofficialmilkywayidle

import com.mcpeyen.unofficialmilkywayidle.AppSettings.Theme
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Any script in the page can send these, so what is not exactly right must not get through */
class SettingChangeTest {
    private val switches = listOf("mobileView", "floating", "celebrations", "haptics", "fightHaptics", "backToCharacters")

    private fun set(key: String, value: String) =
        SettingChange.parse(requireNotNull(parsePageMessage("""{"type":"set","key":"$key","value":$value}""")))

    @Test fun switchesTakeOnlyTrueAndFalse() {
        for (key in switches) {
            for (isOn in listOf(true, false)) assertEquals(isOn, set(key, "$isOn")?.value)
            for (value in listOf("1", "0", "\"true\"", "null", "[true]", "{}")) assertNull("$key $value", set(key, value))
        }
    }

    @Test fun themesGoByTheirId() {
        for (theme in Theme.entries) assertEquals(theme, set("theme", "\"${theme.id}\"")?.value)
        for (value in listOf("\"GAME\"", "\"\"", "0", "null", "[\"jade\"]")) assertNull(value, set("theme", value))
    }

    @Test fun everythingElseIsIgnored() {
        for (key in listOf("lastGame", "last_game", "gameStarts", "viewOffered", "mobile_view", "MobileView", "")) {
            for (value in listOf("true", "1", "\"x\"")) assertNull(key, set(key, value))
        }
        for (raw in listOf("{}", """{"key":"haptics"}""", """{"value":true}""", """{"key":["haptics"],"value":true}""")) {
            assertNull(raw, SettingChange.parse(JSONObject(raw)))
        }
        assertNotNull(set("haptics", "true"))
    }
}
