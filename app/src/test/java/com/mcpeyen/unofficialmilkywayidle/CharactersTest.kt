package com.mcpeyen.unofficialmilkywayidle

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/** Any script in the page can send these, and any app can ask for a character. Only what is exactly right may get through. */
class CharactersTest {
    private val site = "https://www.milkywayidle.com"
    private val jane = GameCharacter(42, "Jane")
    private val john = GameCharacter(43, "John")
    private val pip = GameCharacter(44, "Pip")

    private fun message(json: String) = requireNotNull(parsePageMessage(json))

    @Test fun aCharacterHasAWholeNumberAndAVisibleName() {
        fun parse(id: String, name: String) = CharacterMessage.character(message("""{"id":$id,"name":$name}"""))
        assertEquals(jane, parse("42", "\"Jane\""))
        assertEquals(GameCharacter(CharacterMessage.MOST_ID, "奶牛"), parse("9007199254740991", "\"奶牛\""))
        for (id in listOf("0", "-1", "42.5", "\"42\"", "9007199254740992", "99999999999999999999", "null", "true", "[42]")) assertNull(id, parse(id, "\"Jane\""))
        assertNotNull(parse("1", "\"${"a".repeat(64)}\""))
        for (name in listOf("\"\"", "\"  \"", "5", "null", "\"${"a".repeat(65)}\"", "\"a\\nb\"", "\"a\\u0000\"", "\"a\\u007f\"", "\"\\u202eenaJ\"", "\"a\\u200f\"",
            "\"a\\u2066b\"", "\"a\\u2028b\"", "\"a\\u200bb\"")) assertNull(name, parse("1", name))
    }

    @Test fun aListIsRightAsAWholeOrNotAtAll() {
        fun parse(list: String) = CharacterMessage.list(message("""{"list":$list}"""))
        val a = """{"id":42,"name":"Jane"}"""
        val b = """{"id":43,"name":"John"}"""
        assertEquals(listOf(jane, john), parse("[$a,$b]"))
        assertEquals(emptyList<GameCharacter>(), parse("[]"))
        val five = (1..5).joinToString { """{"id":$it,"name":"Jane"}""" }
        for (list in listOf("[$a,$a]", "[$a,null]", "[$a,{}]", "[$a,[]]", "[$five]", "{}", "null", "\"\"")) assertNull(list, parse(list))
    }

    private fun png(width: Int, height: Int, more: Int = 50): ByteArray {
        val head = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52)
        return head + listOf(width, height).flatMap { n -> listOf(n shr 24, n shr 16, n shr 8, n).map(Int::toByte) } + ByteArray(more)
    }

    @Test fun aPortraitIsASmallSquarePng() {
        fun picture(bytes: ByteArray) = CharacterMessage.picture(JSONObject().put("png", Base64.getEncoder().encodeToString(bytes)))
        for (side in listOf(32, 192, 256)) assertArrayEquals(png(side, side), picture(png(side, side)))
        for ((w, h) in listOf(192 to 191, 0 to 0, 31 to 31, 257 to 257, 65536 to 65536, -1 to -1, 192 to 65728)) assertNull("$w x $h", picture(png(w, h)))
        assertNull("too large", picture(png(192, 192, 150_000)))
        assertNull("no picture", picture("GIF89a, or something else that is long enough".encodeToByteArray()))
        assertNull("cut off", picture(png(192, 192).copyOf(20)))
        assertNull("not in Base64", CharacterMessage.picture(JSONObject().put("png", "a%b")))
        assertNull(CharacterMessage.picture(JSONObject().put("png", 5)))
        assertNull(CharacterMessage.picture(JSONObject()))
    }

    @Test fun whatAPortraitWasDrawnFromIsAPlainText() {
        fun look(value: Any?) = CharacterMessage.look(JSONObject().put("look", value))
        for (value in listOf("avatars_sprite#red_person_1 avatar_outfits_sprite#mage_1~", "x")) assertEquals(value, look(value))
        for (value in listOf("", "a\nb", "<svg>", "a".repeat(301), 5, null)) assertNull("$value", look(value))
    }

    @Test fun theAddressIsPutTogetherByTheApp() {
        assertEquals("$site/game?characterId=42", GameSite.address(site, 42))
        for (raw in listOf("$site/game?characterId=42", "https://milkywayidlecn.com/game?characterId=1", "https://test.milkywayidle.com/game?characterId=9007199254740991"))
            assertEquals(raw, GameSite.addressOf(raw))
        for (raw in listOf(null, "", "$site/", "$site/game", "$site/game?characterId=", "$site/game?characterId=0", "$site/game?characterId=042", "$site/game?characterId=-1",
            "$site/game?characterId=4a", "$site/game?characterId=1\uD835\uDFCF", "$site/game?characterId=\u0661", "$site/game?characterId=1\u0662", "$site/game?characterId=42&x=1", "$site/game?characterId=42#x", "$site/game?characterId=42\n", "$site/game/?characterId=42", "$site/rules?characterId=42",
            "$site/game?characterId=9007199254740992", "$site/game?characterId=99999999999999999999", "$site:444/game?characterId=42", "http://www.milkywayidle.com/game?characterId=42",
            "https://wiki.milkywayidle.com/game?characterId=42", "https://example.com/game?characterId=42", "https://www.milkywayidle.com@example.com/game?characterId=42",
            "https://www.milkywayidle.com.example.com/game?characterId=42", "javascript:alert(1)")) assertNull("$raw", GameSite.addressOf(raw))
    }

    @Test fun aSecondWishCountsWhileThePageOfTheFirstIsOnItsWay() {
        val journey = Journey()
        val (a, b) = listOf(GameSite.address(site, 1), GameSite.address(site, 2))
        assertTrue("nothing asked for: the player moves about", journey.hasArrived(a))
        journey.leaveFor(b)
        journey.setOff()
        assertFalse("the old page still moves", journey.hasArrived("$site/characterSelect"))
        assertEquals(b, journey.to)
        journey.leaveFor(a)
        journey.started(b) // late news of the first, while the scripts for the second are got ready
        assertFalse(journey.hasArrived(b))
        assertEquals("so a third tap, on the first again, is not taken for one on the page that is there", a, journey.to)
        journey.setOff()
        assertFalse(journey.hasArrived("$site/characterSelect"))
        journey.started(a)
        assertTrue(journey.hasArrived(a))
        assertNull(journey.to)
        assertTrue(journey.hasArrived(b))
    }

    @Test fun theServerMaySendThePageElsewhere() {
        val journey = Journey()
        journey.leaveFor(GameSite.address(site, 1))
        journey.setOff()
        journey.started("$site/")
        assertTrue(journey.hasArrived("$site/"))
        assertNull(journey.to)
        journey.started("$site/rules")
        assertNull("a page the player opened is no journey of ours", journey.to)
    }

    @Test fun thePageWithAllCharactersReplacesAndPlayingAdds() {
        val one = Characters.NONE.with(site, jane.copy(look = "a"))
        assertEquals(listOf(jane.copy(look = "a")), one.list)
        assertEquals("a new name keeps the portrait", listOf(GameCharacter(42, "Janet", "a")), one.with(site, GameCharacter(42, "Janet")).list)
        val all = one.with(site, john).with(site, pip)
        assertEquals(listOf(42L, 43L, 44L), all.list.map { it.id })
        val full = all.with(site, GameCharacter(45, "Sam"))
        assertEquals("the last one makes room", listOf(42L, 43L, 44L, 46L), full.with(site, GameCharacter(46, "Kim")).list.map { it.id })
        assertEquals(listOf(john, jane.copy(look = "a")), all.replacedBy(site, listOf(john, jane)).list)
        assertEquals(emptyList<GameCharacter>(), all.replacedBy(site, emptyList()).list)
        val test = "https://test.milkywayidle.com"
        assertEquals("the same number is somebody else there", Characters(test, listOf(jane)), all.with(test, jane))
        assertEquals(Characters(test, listOf(jane)), all.replacedBy(test, listOf(jane)))
    }

    @Test fun aCompleteListIsNotLostAmongManyChanges() {
        val waiting = Waiting<String>(20)
        waiting.add("old list", isAll = true)
        waiting.add("before", isAll = false)
        waiting.add("list", isAll = true)
        repeat(30) { waiting.add("$it", isAll = false) }
        assertEquals(listOf("list") + (11..29).map { "$it" }, waiting.take())
        assertTrue(waiting.isEmpty)
        waiting.add("a", isAll = false); waiting.add("list", isAll = true); waiting.add("b", isAll = false)
        assertEquals("in the order they came", listOf("a", "list", "b"), waiting.take())
    }

    @Test fun whatWasStoredIsCheckedLikeAMessage() {
        val some = Characters(site, listOf(jane.copy(look = "avatars_sprite#cat_1"), john))
        assertEquals(some, Characters.fromJson(parsePageMessage(some.toJson().toString())))
        assertEquals(Characters.NONE, Characters.fromJson(Characters.NONE.toJson()))
        assertEquals(Characters.NONE, Characters.fromJson(null))
        assertEquals(Characters.NONE, Characters.fromJson(some.copy(origin = "https://example.com").toJson()))
    }

    @Test fun nothingInTheWidgetIsCutOffAndNamesGiveWayBeforePortraits() {
        val widths = mapOf("Pip" to 1.6f, "Marigold" to 4.4f, "WWWWWWWWWWWWWWWW" to 14.2f)
        for (width in 110..420 step 10) for (height in 40..240 step 5) for (count in 1..4) for (scale in listOf(1f, 1.3f, 2f)) for ((name, widest) in widths) {
            val what = "$width x $height, $count times $name at $scale"
            val fit = TileFit.of(width, height, count, widest, scale)
            val tile = (width - 2 * fit.side) / count - 2 * TileFit.BESIDE
            val line = (fit.text ?: 0f) * 1.4f
            assertTrue(what, fit.portrait <= tile + 0.01f && fit.above >= fit.side - 0.01f && fit.portrait + line + 2 * fit.above <= height + 0.01f)
            val bare = TileFit.of(width, height, count, 1000f, scale)
            assertNull(what, bare.text)
            assertTrue("$what: large enough to touch and tell apart", bare.portrait >= if (count == 4) 19 else 25)
            if (fit.text == null) continue
            assertTrue(what, fit.text in 9f..12 * scale && fit.text * widest <= tile)
            assertTrue("$what: the name presses the portrait", fit.portrait >= minOf(40f, bare.portrait) - 0.01f)
        }
        // Four cells by one on an ordinary phone, then three characters in less room, and as low as a launcher can make them
        assertNotNull(TileFit.of(320, 90, 4, 4.4f, 1f).text)
        assertNotNull(TileFit.of(240, 90, 3, 4.4f, 1f).text)
        assertNull(TileFit.of(180, 40, 3, 4.4f, 1f).text)
    }

    @Test fun theStartWithoutScriptsIsAlwaysAmongTheShortcuts() {
        fun list(most: Int, characters: Int) = CharacterShortcuts.thatFit(most, List(characters) { "c$it" }, "without", "scripts")
        assertEquals(listOf("without", "scripts"), list(5, 0))
        assertEquals(listOf("c0", "c1", "c2", "without", "scripts"), list(5, 3))
        assertEquals(listOf("c0", "c1", "c2", "without"), list(4, 3))
        assertEquals("most launchers show four", listOf("c0", "c1", "c2", "without", "c3", "scripts"), list(15, 4))
        assertEquals(listOf("c0", "c1", "c2", "without", "c3"), list(5, 4))
        assertEquals(listOf("c0", "without"), list(2, 3))
        for (most in 0..1) assertEquals(listOf("without"), list(most, 3))
    }
}
