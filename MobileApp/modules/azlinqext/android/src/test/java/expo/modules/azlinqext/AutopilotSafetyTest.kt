package expo.modules.azlinqext

import expo.modules.azlinqext.autopilot.AutopilotMode
import expo.modules.azlinqext.autopilot.AutopilotPolicy
import expo.modules.azlinqext.autopilot.AutopilotSettings
import expo.modules.azlinqext.autopilot.Decision
import expo.modules.azlinqext.autopilot.Incoming
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutopilotSafetyTest {
    private fun auto(never: List<String> = emptyList()) = AutopilotSettings(mode = AutopilotMode.AUTO, neverAuto = never)
    private fun msg(sender: String) = Incoming(sender, "Are you coming to the meeting?", false)

    @Test fun neverAutoListStillDraftsButNeverAnswersByItself() {
        val d = AutopilotPolicy.decide(auto(listOf("Bishop Anthony")), msg("bishop  anthony!")) as Decision.Draft
        assertFalse(d.auto)
        assertTrue((AutopilotPolicy.decide(auto(), msg("Ama")) as Decision.Draft).auto)
    }

    @Test fun quietHoursWrapPastMidnight() {
        val s = AutopilotSettings(quietStart = 22 * 60, quietEnd = 7 * 60)
        assertTrue(AutopilotPolicy.inQuietHours(s, 23 * 60))
        assertTrue(AutopilotPolicy.inQuietHours(s, 3 * 60))
        assertFalse(AutopilotPolicy.inQuietHours(s, 7 * 60))
        assertFalse(AutopilotPolicy.inQuietHours(s, 12 * 60))
        assertFalse(AutopilotPolicy.inQuietHours(AutopilotSettings(), 3 * 60))
    }

    @Test fun quietHoursWithinOneDayAndBadWindowsAreIgnored() {
        assertTrue(AutopilotPolicy.inQuietHours(AutopilotSettings(quietStart = 13 * 60, quietEnd = 14 * 60), 13 * 60 + 30))
        val parsed = AutopilotSettings.parse(AutopilotSettings(quietStart = 600, quietEnd = 600).toJson())
        assertEquals(-1, parsed.quietStart)
    }

    @Test fun settingsKeepSafetyChoicesAndRejectBadUndoTimes() {
        val back = AutopilotSettings.parse(AutopilotSettings(neverAuto = listOf("Ama", "ama"), quietStart = 60, quietEnd = 120, undoSeconds = 15).toJson())
        assertEquals(listOf("Ama"), back.neverAuto)
        assertEquals(15, back.undoSeconds)
        assertEquals(30, AutopilotSettings.parse(AutopilotSettings(undoSeconds = 7).toJson()).undoSeconds)
        assertEquals(30, AutopilotSettings.parse(null).undoSeconds)
    }
}
