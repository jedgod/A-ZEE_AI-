package expo.modules.azlinqext.autopilot

import org.json.JSONArray
import org.json.JSONObject

/**
 * OFF: nothing. SELECTED: draft only for the conversations the user listed. DRAFT: draft for every one-to-one conversation.
 * A draft opens in a review screen, and nothing is handed to the app until the user taps Send there.
 * AUTO: like DRAFT, but a reply that passes every safety check is sent without waiting for approval; anything that does not
 * pass becomes an ordinary draft. AUTO is only ever set by the user choosing it (older saved choices of "everyone" are read as DRAFT).
 */
enum class AutopilotMode(val key: String) {
    OFF("off"), SELECTED("selected"), DRAFT("draft"), AUTO("auto");
    companion object { fun of(key: String?) = values().firstOrNull { it.key == key } ?: if (key == "everyone") DRAFT else OFF }
}

data class Contact(val name: String, val kind: String) {
    /** Friends get a casual tone, professional contacts a professional one. */
    val tone: String get() = if (kind == "professional") "professional" else "casual"
}

data class AutopilotSettings(
    val mode: AutopilotMode = AutopilotMode.OFF,
    val replyToMessages: Boolean = true,
    val defaultKind: String = "friend",
    val contacts: List<Contact> = emptyList(),
    val paused: Boolean = false,
    val digestMinutes: Int = 0,
    /** Names that are drafted for review but never answered automatically, whatever the mode. */
    val neverAuto: List<String> = emptyList(),
    /** Quiet hours as minutes after midnight; both -1 means off. No automatic replies are sent inside them (drafts still wait for review). */
    val quietStart: Int = -1,
    val quietEnd: Int = -1,
    /** How long an automatic reply waits, with an Undo button, before it goes out. 0 sends at once. */
    val undoSeconds: Int = DEFAULT_UNDO,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("mode", mode.key).put("reply", replyToMessages).put("defaultKind", defaultKind).put("paused", paused).put("digestMinutes", digestMinutes)
        .put("quietStart", quietStart).put("quietEnd", quietEnd).put("undoSeconds", undoSeconds)
        .put("neverAuto", JSONArray().also { a -> neverAuto.forEach { a.put(it) } })
        .put("contacts", JSONArray().also { a -> contacts.forEach { a.put(JSONObject().put("name", it.name).put("kind", it.kind)) } })

    companion object {
        const val DEFAULT_UNDO = 30
        val UNDO_CHOICES = listOf(0, 15, 30, 60)
        fun parse(json: JSONObject?): AutopilotSettings {
            if (json == null) return AutopilotSettings()
            val list = json.optJSONArray("contacts")
            val contacts = (0 until (list?.length() ?: 0)).mapNotNull { i ->
                val c = list!!.optJSONObject(i) ?: return@mapNotNull null
                val name = c.optString("name").trim().take(80)
                if (name.isEmpty()) null else Contact(name, if (c.optString("kind") == "professional") "professional" else "friend")
            }.distinctBy { AutopilotPolicy.norm(it.name) }.take(200)
            val never = json.optJSONArray("neverAuto")
            val neverAuto = (0 until (never?.length() ?: 0)).mapNotNull { i -> never!!.optString(i).trim().take(80).ifEmpty { null } }.distinctBy { AutopilotPolicy.norm(it) }.take(200)
            val qs = json.optInt("quietStart", -1); val qe = json.optInt("quietEnd", -1)
            val quietOk = qs in 0..1439 && qe in 0..1439 && qs != qe
            return AutopilotSettings(
                neverAuto = neverAuto, quietStart = if (quietOk) qs else -1, quietEnd = if (quietOk) qe else -1,
                undoSeconds = json.optInt("undoSeconds", DEFAULT_UNDO).let { if (it in UNDO_CHOICES) it else DEFAULT_UNDO },
                mode = AutopilotMode.of(json.optString("mode")), replyToMessages = json.optBoolean("reply", true),
                defaultKind = if (json.optString("defaultKind") == "professional") "professional" else "friend",
                contacts = contacts, paused = json.optBoolean("paused", false),
                digestMinutes = json.optInt("digestMinutes", 0).let { if (it in listOf(1, 5, 15, 30, 60, 120, 240)) it else 0 },
            )
        }
    }
}

data class Incoming(val sender: String, val text: String, val isGroup: Boolean)

/** One line of a chat notification's history. */
data class Line(val text: String, val fromUser: Boolean)

sealed class Decision {
    /** Do nothing, and do not send the text anywhere. */
    data class Ignore(val reason: String) : Decision()
    /** Write a reply. It is shown for review, unless [auto] (the user chose automatic replies) and every send check passes. */
    data class Draft(val tone: String, val reason: String = "", val auto: Boolean = false) : Decision()
}

object AutopilotPolicy {
    const val MAX_MESSAGE_CHARS = 1000

    /** How many unanswered messages one reply takes into account. */
    const val MAX_UNANSWERED = 3
    /** Catch-up looks at the newest unanswered conversations only, so switching on never sets off a burst. */
    const val MAX_CATCH_UP = 3
    const val LIVE_AGE_MS = 10 * 60_000L
    /** A message older than this is never answered automatically; it can still be drafted for review. */
    const val CATCH_UP_AGE_MS = 12 * 3_600_000L
    /** Unanswered messages still waiting in the notifications are drafted for review up to this age (the user has neither read nor answered them). */
    const val DRAFT_AGE_MS = 14 * 24 * 3_600_000L

    /** The other person's latest messages since the user last wrote, oldest first. Empty when the user had the last word. */
    fun unanswered(lines: List<Line>): String =
        lines.takeLastWhile { !it.fromUser }.map { it.text.trim() }.filter { it.isNotEmpty() }.takeLast(MAX_UNANSWERED).joinToString("\n").takeLast(MAX_MESSAGE_CHARS)

    fun norm(s: String) = s.lowercase().filter { it.isLetterOrDigit() }

    private val CODE = Regex("""\b\d{4,8}\b""")
    private val CODE_WORDS = Regex("""(?i)\b(otp|one[- ]time|verification|verify|security code|passcode|pin|2fa|login code|confirm(?:ation)? code)\b""")
    private val SENSITIVE = Regex("""(?i)\b(password|passcode|cvv|ssn|social security|card number|account number|routing number|iban|swift|wire transfer|send money|bitcoin|crypto wallet|seed phrase|loan|bail|arrest|lawyer|legal action|diagnos\w*|prescription|suicid\w*|emergency|urgent help)\b""")

    /** Texts that must never be processed: codes, credentials, money, legal, medical, crisis. */
    fun sensitive(text: String): Boolean = (CODE.containsMatchIn(text) && CODE_WORDS.containsMatchIn(text)) || SENSITIVE.containsMatchIn(text)

    private val SUMMARY = Regex("""(?i)^\d+ (new )?messages?\b|^\d+ messages? from \d+ chats?|^checking for new messages|^new messages$""")

    fun contactFor(settings: AutopilotSettings, sender: String): Contact? {
        val n = norm(sender)
        return if (n.isEmpty()) null else settings.contacts.firstOrNull { norm(it.name) == n }
    }

    fun decide(settings: AutopilotSettings, msg: Incoming): Decision {
        if (settings.mode == AutopilotMode.OFF || settings.paused || !settings.replyToMessages) return Decision.Ignore("off")
        val text = msg.text.trim()
        if (msg.sender.isBlank() || text.length < 2 || SUMMARY.containsMatchIn(text)) return Decision.Ignore("not a message")
        if (sensitive(text)) return Decision.Ignore("sensitive")
        val contact = contactFor(settings, msg.sender)
        if (settings.mode == AutopilotMode.SELECTED && contact == null) return Decision.Ignore("not selected")
        if (msg.isGroup) return Decision.Ignore("group chat")
        val tone = (contact?.kind ?: settings.defaultKind).let { if (it == "professional") "professional" else "casual" }
        return Decision.Draft(tone, auto = settings.mode == AutopilotMode.AUTO && !looksAutomated(msg.sender) && !neverAuto(settings, msg.sender))
    }

    /** True when the user put this sender on the never-answer-automatically list. */
    fun neverAuto(settings: AutopilotSettings, sender: String): Boolean {
        val n = norm(sender)
        return n.isNotEmpty() && settings.neverAuto.any { norm(it) == n }
    }

    /** True when [minuteOfDay] (0..1439) is inside the quiet hours; a window such as 22:00 to 07:00 wraps past midnight. */
    fun inQuietHours(settings: AutopilotSettings, minuteOfDay: Int): Boolean {
        val s = settings.quietStart; val e = settings.quietEnd
        if (s < 0 || e < 0) return false
        return if (s < e) minuteOfDay in s until e else minuteOfDay >= s || minuteOfDay < e
    }

    fun quietNow(settings: AutopilotSettings, nowMs: Long = System.currentTimeMillis()): Boolean {
        val c = java.util.Calendar.getInstance().apply { timeInMillis = nowMs }
        return inQuietHours(settings, c.get(java.util.Calendar.HOUR_OF_DAY) * 60 + c.get(java.util.Calendar.MINUTE))
    }

    private val ROBOT = Regex("""(?i)no[-_ ]?reply|do[-_ ]?not[-_ ]?reply|notification|alert|verify""")

    /** Short codes ("48123"), no-reply senders and the like: a robot on the other end. Never answered automatically. */
    fun looksAutomated(sender: String): Boolean {
        val s = sender.trim()
        return (s.isNotEmpty() && s.length <= 6 && s.all { it.isDigit() }) || ROBOT.containsMatchIn(s)
    }

    /**
     * Which notifications are worth reading: the known chat and SMS apps, and any other app whose notification is a message or an
     * email, or that has a reply box (two-way). One-way alerts (promotions, banking, news) are never read. [category] is
     * Notification.CATEGORY_MESSAGE ("msg") or CATEGORY_EMAIL ("email").
     */
    fun worthReading(known: Boolean, category: String?, hasReplyBox: Boolean) = known || hasReplyBox || category == "msg" || category == "email"

    private val NUM = Regex("""\d[\d:.,/-]*""")
    private val LINK = Regex("""(?i)https?://|www\.|[\w.+-]+@[\w-]+\.""")
    private fun clean(s: String) = s.trim('.', ',', ':', '-', '/')

    /**
     * True when a draft repeats only numbers, dates and links that are in the message it answers. When false the review
     * screen warns "this mentions details that were not in their message", so the user checks them before sending.
     */
    fun draftAddsNoDetails(message: String, reply: String): Boolean {
        if (reply.isBlank() || reply.length > 600 || sensitive(reply)) return false
        val seen = NUM.findAll(message).map { clean(it.value) }.toSet()
        if (NUM.findAll(reply).any { clean(it.value) !in seen }) return false
        return !(LINK.containsMatchIn(reply) && !LINK.containsMatchIn(message))
    }
}
