package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class PageMessageTest {
    @Test
    fun checksNestingBeforeParsingButSkipsQuotedTextAndExports() {
        val deep = "[".repeat(10000) + "]".repeat(10000)
        assertNull(parsePageMessage("""{"list":$deep}"""))
        assertNull(parsePageMessage("""{/*"*/"list":$deep}"""))
        val text = "\"$deep\\\"$deep\\"
        assertEquals(text, parsePageMessage(JSONObject().put("body", text).toString())?.getString("body"))
        val data = "a+/A".repeat(500_000)
        assertEquals(data, parsePageMessage("""{"data":"$data"}""")?.getString("data"))
        assertNotNull(parsePageMessage(List(100) { "{}" }.joinToString(",", "{\"items\":[", "]}")))
    }
}
