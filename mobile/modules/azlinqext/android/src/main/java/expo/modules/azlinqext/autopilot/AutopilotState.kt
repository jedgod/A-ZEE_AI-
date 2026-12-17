package expo.modules.azlinqext.autopilot

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** The user's autopilot choices and the activity log. Stored privately on the phone; nothing here is sent anywhere. */
class AutopilotStore(context: Context) {
    /** The activity log lives here, not in SharedPreferences: noBackupFilesDir is left out of Android cloud backup and device transfer, so sent replies stay on this phone. */
    private val logFile = java.io.File(context.applicationContext.noBackupFilesDir, "autopilot_log.json")
    private val prefs = context.applicationContext.getSharedPreferences("azlinqext_autopilot", Context.MODE_PRIVATE)

    fun load(): AutopilotSettings = try { AutopilotSettings.parse(prefs.getString("settings", null)?.let(::JSONObject)) } catch (_: Exception) { AutopilotSettings() }
    fun save(settings: AutopilotSettings) { prefs.edit().putString("settings", settings.toJson().toString()).apply() }

    /** What it did, so the user can always check. Holds the reply text (the user's own words) and who it was for, never the incoming message. */
    @Synchronized fun log(action: String, sender: String, note: String = "", reply: String = "") {
        val entries = readLog()
        val entry = JSONObject().put("t", System.currentTimeMillis()).put("action", action).put("sender", sender.take(80)).put("note", note.take(120)).put("reply", reply.take(400))
        val next = JSONArray().put(entry)
        for (i in 0 until minOf(entries.length(), MAX_LOG - 1)) next.put(entries.getJSONObject(i))
        try { logFile.writeText(next.toString()) } catch (_: Exception) { }
    }

    /** Newest first. Entries older than [RETAIN_DAYS] days are dropped, and an older log kept in SharedPreferences is moved into the private file once. */
    @Synchronized fun readLog(): JSONArray {
        val old = prefs.getString("log", null)
        if (old != null && !logFile.exists()) { try { logFile.writeText(old) } catch (_: Exception) { } }
        if (old != null) prefs.edit().remove("log").apply()
        val all = try { JSONArray(if (logFile.exists()) logFile.readText() else "[]") } catch (_: Exception) { JSONArray() }
        val cutoff = System.currentTimeMillis() - RETAIN_DAYS * 86_400_000L
        val kept = JSONArray()
        for (i in 0 until all.length()) all.optJSONObject(i)?.let { if (it.optLong("t") >= cutoff) kept.put(it) }
        if (kept.length() != all.length()) try { logFile.writeText(kept.toString()) } catch (_: Exception) { }
        return kept
    }
    @Synchronized fun clearLog() { logFile.delete(); prefs.edit().remove("log").apply() }

    /** Messages already answered automatically, so a restart never answers them twice. Only a number derived from each is kept. */
    @Synchronized fun wasAnswered(key: String): Boolean = key.hashCode().toString() in prefs.getString("answered", "").orEmpty().split(',')
    @Synchronized fun markAnswered(key: String) {
        val kept = prefs.getString("answered", "").orEmpty().split(',').filter { it.isNotEmpty() }.takeLast(199)
        prefs.edit().putString("answered", (kept + key.hashCode().toString()).joinToString(",")).apply()
    }

    /** When the last check-in was posted, so the next one reports only what is new. */
    var lastDigestMs: Long
        get() = prefs.getLong("lastDigest", 0L)
        set(value) { prefs.edit().putLong("lastDigest", value).apply() }

    companion object {
        const val MAX_LOG = 100
        const val RETAIN_DAYS = 30
        @Volatile private var instance: AutopilotStore? = null
        fun get(context: Context): AutopilotStore = instance ?: synchronized(this) { instance ?: AutopilotStore(context).also { instance = it } }
    }
}

/** The latest incoming messages, kept in memory only (never written to disk) for the check-in summary. Gone when the app process ends. */
object RecentInbox {
    data class Item(val sender: String, val text: String, val timeMs: Long)
    private val items = ArrayDeque<Item>()

    @Synchronized fun add(sender: String, text: String, timeMs: Long) {
        items.addLast(Item(sender, text.take(300), timeMs))
        while (items.size > 40) items.removeFirst()
    }
    @Synchronized fun all(): List<Item> = items.toList()
    @Synchronized fun since(ms: Long): List<Item> = items.filter { it.timeMs >= ms }
    @Synchronized fun clear() = items.clear()

    /** A plain digest without any AI: who wrote, how many times, and the latest line from each. */
    fun digest(list: List<Item>): String {
        if (list.isEmpty()) return "No new messages."
        val bySender = LinkedHashMap<String, MutableList<Item>>()
        list.forEach { bySender.getOrPut(it.sender) { mutableListOf() }.add(it) }
        return bySender.entries.joinToString("\n") { (who, msgs) -> "$who (${msgs.size}): ${msgs.last().text.take(120)}" }
    }
}
