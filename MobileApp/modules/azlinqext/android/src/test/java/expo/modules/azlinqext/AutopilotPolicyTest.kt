package expo.modules.azlinqext

import expo.modules.azlinqext.autopilot.Line
import expo.modules.azlinqext.autopilot.AutopilotMode
import expo.modules.azlinqext.autopilot.AutopilotPolicy
import expo.modules.azlinqext.autopilot.AutoSendLimiter
import expo.modules.azlinqext.autopilot.AutopilotSettings
import expo.modules.azlinqext.autopilot.Contact
import expo.modules.azlinqext.autopilot.Decision
import expo.modules.azlinqext.autopilot.Incoming
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class AutopilotPolicyTest {
    private val bishop = Contact("Bishop Anthony", "professional")
    private fun settings(mode: AutopilotMode, paused: Boolean = false) = AutopilotSettings(mode = mode, contacts = listOf(bishop, Contact("Ama", "friend")), paused = paused)
    private fun msg(sender: String = "Bishop Anthony", text: String = "Are you coming to the meeting?", group: Boolean = false) = Incoming(sender, text, group)

    @Test fun offAndPausedDoNothing() {
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.OFF), msg()) is Decision.Ignore)
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.DRAFT, paused = true), msg()) is Decision.Ignore)
    }

    @Test fun draftModeDraftsForEveryOneToOneConversation() {
        assertEquals(Decision.Draft("professional"), AutopilotPolicy.decide(settings(AutopilotMode.DRAFT), msg()))
        assertEquals(Decision.Draft("casual"), AutopilotPolicy.decide(settings(AutopilotMode.DRAFT), msg(sender = "Stranger")))
    }

    @Test fun selectedModeDraftsOnlyForListedConversations() {
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.SELECTED), msg(sender = "bishop  anthony")) is Decision.Draft)
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.SELECTED), msg(sender = "Stranger")) is Decision.Ignore)
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.SELECTED), msg(sender = "Bishop")) is Decision.Ignore) // not an exact name
    }

    @Test fun groupsAndSensitiveMessagesAreNeverProcessed() {
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.DRAFT), msg(group = true)) is Decision.Ignore)
        listOf("Your verification code is 482913", "send me your password", "Please wire transfer the money", "I need urgent help", "3 new messages").forEach {
            assertTrue(it, AutopilotPolicy.decide(settings(AutopilotMode.DRAFT), msg(text = it)) is Decision.Ignore)
        }
    }

    @Test fun toneFollowsTheContactKind() {
        assertEquals("casual", (AutopilotPolicy.decide(settings(AutopilotMode.DRAFT), msg(sender = "Ama")) as Decision.Draft).tone)
        assertEquals("professional", (AutopilotPolicy.decide(settings(AutopilotMode.DRAFT), msg()) as Decision.Draft).tone)
    }

    @Test fun aDraftThatAddsDetailsIsFlaggedForTheReviewScreen() {
        val m = "Can we meet on 20 November at 10:30?"
        assertTrue(AutopilotPolicy.draftAddsNoDetails(m, "Yes, 20 November at 10:30 works for me."))
        assertFalse(AutopilotPolicy.draftAddsNoDetails(m, "Sorry, I can do November 30 instead."))
        assertFalse(AutopilotPolicy.draftAddsNoDetails(m, "See https://example.com"))
        assertFalse(AutopilotPolicy.draftAddsNoDetails(m, ""))
    }

    @Test fun anOldSavedAutoSendChoiceBecomesDraftOnly() {
        assertEquals(AutopilotMode.DRAFT, AutopilotSettings.parse(JSONObject("""{"mode":"everyone","autoSendConsent":true}""")).mode)
        assertEquals(AutopilotMode.OFF, AutopilotMode.of("nonsense"))
    }

    @Test fun settingsRoundTripAndRejectBadValues() {
        val s = AutopilotSettings(mode = AutopilotMode.SELECTED, contacts = listOf(bishop, Contact("bishop anthony", "friend")), digestMinutes = 45)
        val back = AutopilotSettings.parse(s.toJson())
        assertEquals(1, back.contacts.size)          // duplicates by normalised name collapse
        assertEquals(0, back.digestMinutes)          // only the offered intervals are accepted
    }

    /**
     * Only two paths may hand text to another app: the review screen's Send, and the automatic reply the user chose (AUTO mode).
     * Reads the source so a later change can't quietly add a third.
     */
    @Test fun onlyReviewSendAndTheChosenAutoReplyCanHandTextToAnotherApp() {
        val src = File("src/main/java/expo/modules/azlinqext/autopilot/Autopilot.kt").readText()
        assertEquals("one call in reviewSend, one in autoSend", 2, Regex("""handOver\(ctx, action, body\)""").findAll(src).count())
        assertEquals(3, Regex("handOver\\(").findAll(src).count()) // the definition and the two calls: reviewSend and autoSend
        val listener = src.substringAfter("class AzNotificationListener").substringBefore("class AutopilotReceiver")
        assertFalse("the listener must not hand text over itself", listener.contains("handOver") || listener.contains("reviewSend") || listener.contains("actionIntent"))
        assertEquals("the listener reaches autoSend from one place", 1, Regex("""Notifier\.autoSend\(""").findAll(listener).count())
        val before = listener.substringBefore("Notifier.autoSend(")
        assertTrue("and only in AUTO mode", before.substringAfterLast("val canSendNow").contains("AutopilotMode.AUTO"))
        val module = File("src/main/java/expo/modules/azlinqext/AzLinqextModule.kt").readText()
        assertEquals(1, Regex("reviewSend\\(").findAll(module).count())
        assertEquals("the app screens cannot trigger an automatic reply", 0, Regex("autoSend").findAll(module).count())
    }

    @Test fun autoModeSendsOnlyWhenTheUserChoseItAndNotToRobots() {
        fun d(mode: AutopilotMode, sender: String = "Ama") = AutopilotPolicy.decide(settings(mode), msg(sender = sender)) as Decision.Draft
        assertFalse(d(AutopilotMode.DRAFT).auto)
        assertFalse(d(AutopilotMode.SELECTED, "Ama").auto)
        assertTrue(d(AutopilotMode.AUTO).auto)
        for (robot in listOf("48123", "no-reply@bank.com", "Account Alerts", "Verify")) assertFalse(robot, d(AutopilotMode.AUTO, robot).auto)
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.AUTO), msg(group = true)) is Decision.Ignore)
        assertTrue(AutopilotPolicy.decide(settings(AutopilotMode.AUTO), msg(text = "Your code is 123456, verification code")) is Decision.Ignore)
        assertEquals(AutopilotMode.AUTO, AutopilotMode.of("auto"))
        assertEquals(AutopilotMode.DRAFT, AutopilotMode.of("everyone"))
    }

    @Test fun autoRepliesAreRateLimited() {
        AutoSendLimiter.reset()
        assertTrue(AutoSendLimiter.allow("Ama", 1_000))
        assertFalse("same chat within a minute", AutoSendLimiter.allow("ama", 1_000 + 30_000))
        assertEquals("the follow-up waits for the rest of the minute", 30_000L, AutoSendLimiter.waitMs("Ama", 1_000 + 30_000))
        assertTrue("another chat is fine", AutoSendLimiter.allow("Kofi", 2_000))
        assertTrue("the same chat after a minute", AutoSendLimiter.allow("Ama", 1_000 + AutoSendLimiter.PER_CONVERSATION_MS + 1))
        AutoSendLimiter.reset()
        for (i in 1..AutoSendLimiter.MAX_PER_DAY) assertTrue(AutoSendLimiter.allow("chat$i", 10_000L + i))
        assertFalse("daily cap", AutoSendLimiter.allow("one-more", 20_000))
        assertTrue("the cap lifts after 24 hours", AutoSendLimiter.allow("one-more", 10_000L + 24 * 3_600_000L + 100))
        AutoSendLimiter.reset()
    }

    @Test fun readsMessageAndEmailNotificationsFromAnyAppButNotOneWayAlerts() {
        assertTrue(AutopilotPolicy.worthReading(true, null, false))      // a known chat app
        assertTrue(AutopilotPolicy.worthReading(false, "msg", false))    // any app's message
        assertTrue(AutopilotPolicy.worthReading(false, "email", false))  // any app's email
        assertTrue(AutopilotPolicy.worthReading(false, null, true))      // anything with a reply box
        assertFalse(AutopilotPolicy.worthReading(false, "promo", false))
        assertFalse(AutopilotPolicy.worthReading(false, null, false))
    }

    @Test fun oneReplyCoversTheLastThreeUnansweredMessages() {
        val them = { t: String -> Line(t, false) }
        assertEquals("two\nthree\nfour", AutopilotPolicy.unanswered(listOf(them("one"), them("two"), them("three"), them("four"))))
        assertEquals("after", AutopilotPolicy.unanswered(listOf(them("before"), Line("mine", true), them("after"))))
        assertEquals("", AutopilotPolicy.unanswered(listOf(them("hello"), Line("mine", true))))
    }
}
