package expo.modules.azlinqext.autopilot

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import expo.modules.azlinqext.ai.ApiClient
import expo.modules.azlinqext.ai.ApiFailure
import expo.modules.azlinqext.ai.ReplyRequest
import expo.modules.azlinqext.store.KeyboardStore
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Apps with a friendly name. AZLinqext may read message notifications from every app (see [AutopilotPolicy.worthReading]), but
 * only from conversations that pass the safety rules: codes, credentials, money and similar are never processed, and group chats are skipped.
 */
object AutopilotApps {
    val labels: Map<String, String> = linkedMapOf(
        "com.whatsapp" to "WhatsApp", "com.whatsapp.w4b" to "WhatsApp Business", "org.telegram.messenger" to "Telegram", "org.telegram.messenger.web" to "Telegram",
        "org.thoughtcrime.securesms" to "Signal", "com.google.android.apps.messaging" to "Google Messages", "com.samsung.android.messaging" to "Samsung Messages", "com.android.mms" to "Messages",
    )
    val packages: Set<String> get() = labels.keys
}

/**
 * Limits for automatic replies, so two auto-repliers can't talk to each other forever and nothing is sent in a burst:
 * one automatic reply per conversation per minute (a follow-up waits for its turn), and at most 30 in any 24 hours. In memory; resets with the app process.
 */
object AutoSendLimiter {
    const val PER_CONVERSATION_MS = 60_000L
    const val MAX_PER_DAY = 30
    private val lastBySender = HashMap<String, Long>()
    private val sent = ArrayDeque<Long>()

    /** How long until this conversation may get its next automatic reply: 0 now, -1 when the daily cap is used up. */
    @Synchronized fun waitMs(sender: String, now: Long): Long {
        while (sent.isNotEmpty() && now - sent.first() > 24 * 3_600_000L) sent.removeFirst()
        if (sent.size >= MAX_PER_DAY) return -1
        val last = lastBySender[AutopilotPolicy.norm(sender)] ?: return 0
        return (last + PER_CONVERSATION_MS - now).coerceAtLeast(0)
    }

    @Synchronized fun allow(sender: String, now: Long): Boolean {
        while (sent.isNotEmpty() && now - sent.first() > 24 * 3_600_000L) sent.removeFirst()
        val key = AutopilotPolicy.norm(sender)
        val last = lastBySender[key]
        if (last != null && now - last < PER_CONVERSATION_MS) return false
        if (sent.size >= MAX_PER_DAY) return false
        lastBySender[key] = now; sent.addLast(now)
        if (lastBySender.size > 500) lastBySender.entries.removeAll { now - it.value > PER_CONVERSATION_MS }
        return true
    }
    @Synchronized fun reset() { lastBySender.clear(); sent.clear() }
}

/** A reply waiting for the user's review. Held in memory only; if the app process ends, the draft expires. */
class PendingDraft(val id: Int, val action: Notification.Action?, val sender: String, val message: String, val reply: String, val packageName: String, val appLabel: String, val warning: String)

object Notifier {
    const val DRAFTS = "azlinqext_autopilot_drafts"
    const val CHECKINS = "azlinqext_autopilot_checkins"
    private val nextId = AtomicInteger(9000)
    private val drafts = LinkedHashMap<Int, PendingDraft>()

    private fun manager(ctx: Context) = ctx.getSystemService(NotificationManager::class.java)

    private fun channels(ctx: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val m = manager(ctx)
        m.createNotificationChannel(NotificationChannel(DRAFTS, "AZLinqext drafts", NotificationManager.IMPORTANCE_HIGH).apply { description = "Drafts for you to review"; lockscreenVisibility = Notification.VISIBILITY_PRIVATE })
        m.createNotificationChannel(NotificationChannel(CHECKINS, "AZLinqext check-ins", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "A reminder when drafts or messages are waiting"; lockscreenVisibility = Notification.VISIBILITY_PRIVATE })
    }

    private fun builder(ctx: Context, channel: String) = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, channel) else @Suppress("DEPRECATION") Notification.Builder(ctx)

    /** The lock screen shows only this generic version; the details appear after the phone is unlocked. */
    private fun generic(ctx: Context, channel: String, title: String): Notification =
        builder(ctx, channel).setSmallIcon(android.R.drawable.ic_dialog_email).setContentTitle(title).build()

    private fun dismissIntent(ctx: Context, id: Int): PendingIntent =
        PendingIntent.getBroadcast(ctx, id, Intent(ctx, AutopilotReceiver::class.java).setAction("dismiss").putExtra("id", id), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** Opens the in-app review screen for this draft (azee://review?id=…). */
    private fun reviewIntent(ctx: Context, id: Int): PendingIntent =
        PendingIntent.getActivity(ctx, id, Intent(Intent.ACTION_VIEW, Uri.parse("azee://review?id=$id")).setPackage(ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    fun postDraft(ctx: Context, d: PendingDraft) {
        channels(ctx)
        synchronized(drafts) { drafts[d.id] = d; while (drafts.size > 30) drafts.remove(drafts.keys.first()) }
        val b = builder(ctx, DRAFTS).setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle("Review draft for ${d.sender}").setContentText("${d.appLabel} · tap to review before sending")
            .setAutoCancel(true).setContentIntent(reviewIntent(ctx, d.id)).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(generic(ctx, DRAFTS, "You have a draft to review"))
        b.addAction(Notification.Action.Builder(null, "Review", reviewIntent(ctx, d.id)).build())
        b.addAction(Notification.Action.Builder(null, "Dismiss", dismissIntent(ctx, d.id)).build())
        manager(ctx).notify(d.id, b.build())
    }

    private fun undoIntent(ctx: Context, id: Int): PendingIntent =
        PendingIntent.getBroadcast(ctx, id + 500_000, Intent(ctx, AutopilotReceiver::class.java).setAction("undo").putExtra("id", id), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    /** Shown while an automatic reply is held back: the user can tap Undo until it goes out. Lock screen shows nothing specific. */
    fun postUndo(ctx: Context, d: PendingDraft, seconds: Int) {
        channels(ctx)
        val b = builder(ctx, DRAFTS).setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle("Replying to ${d.sender} in $seconds seconds").setContentText("${d.appLabel} · tap Undo to stop it and keep a draft")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(generic(ctx, DRAFTS, "An automatic reply is about to be sent"))
            .addAction(Notification.Action.Builder(null, "Undo", undoIntent(ctx, d.id)).build())
        if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(seconds * 1000L + 2_000L)
        manager(ctx).notify(d.id, b.build())
    }

    fun newId() = nextId.incrementAndGet()
    fun peek(id: Int): PendingDraft? = synchronized(drafts) { drafts[id] }
    fun take(id: Int): PendingDraft? = synchronized(drafts) { drafts.remove(id) }
    fun cancel(ctx: Context, id: Int) = manager(ctx).cancel(id)

    fun postCheckIn(ctx: Context, title: String, text: String) {
        channels(ctx)
        manager(ctx).notify(nextId.incrementAndGet(), builder(ctx, CHECKINS).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title).setContentText(text.lineSequence().first()).setStyle(Notification.BigTextStyle().bigText(text)).setAutoCancel(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(generic(ctx, CHECKINS, "You have drafts to review")).build())
    }

    /**
     * Hands [text] to the chat app's own notification reply box, as if the user typed it there. This is only ever called from
     * [reviewSend], which runs when the user taps Send on the review screen.
     */
    private fun handOver(ctx: Context, action: Notification.Action, text: String): Boolean {
        val inputs = action.remoteInputs ?: return false
        val intent = Intent()
        val results = Bundle().also { b -> inputs.forEach { b.putCharSequence(it.resultKey, text) } }
        RemoteInput.addResultsToIntent(inputs, intent, results)
        return try { action.actionIntent.send(ctx, 0, intent); true } catch (_: PendingIntent.CanceledException) { false }
    }

    /** The user's explicit Send on the review screen. Returns false if the chat's reply action is no longer available. */
    fun reviewSend(ctx: Context, id: Int, text: String): Boolean {
        val draft = peek(id) ?: return false
        val action = draft.action ?: return false
        val body = text.trim()
        if (body.isEmpty()) return false
        if (!handOver(ctx, action, body)) return false
        take(id); cancel(ctx, id)
        AutopilotStore.get(ctx).log("handed", draft.sender, "Reply handed to ${draft.appLabel}")
        return true
    }

    /**
     * Automatic reply: only reached from the listener, only when the user chose AUTO mode, and only for a reply that passed the
     * send checks (one-to-one, not sensitive, no invented details, rate limits). Always logged so the user can see it.
     */
    fun autoSend(ctx: Context, action: Notification.Action, sender: String, reply: String, appLabel: String): Boolean {
        val body = reply.trim()
        if (body.isEmpty()) return false
        if (!handOver(ctx, action, body)) return false
        AutopilotStore.get(ctx).log("sent", sender, "Sent automatically in $appLabel", body)
        return true
    }

    /** Forgets every pending draft and removes their notifications (used when the user switches Autopilot off). */
    fun clearAll(ctx: Context) {
        val ids = synchronized(drafts) { drafts.keys.toList().also { drafts.clear() } }
        ids.forEach { cancel(ctx, it) }
    }

    fun reviewDismiss(ctx: Context, id: Int) {
        val draft = take(id)
        cancel(ctx, id)
        if (draft != null) AutopilotStore.get(ctx).log("dismissed", draft.sender, "You dismissed the draft")
    }
}

/** Reads message notifications and writes a draft for review (or, in AUTO mode, a reply that goes out by itself), according to the user's chosen mode. */
class AzNotificationListener : NotificationListenerService() {
    private val pool = Executors.newSingleThreadScheduledExecutor()
    /** The newest message being answered in each conversation, so an older reply is never sent after a follow-up arrived. */
    private val latest = ConcurrentHashMap<String, String>()
    private val seen = LinkedHashSet<String>()
    private val attempts = ConcurrentHashMap<String, Int>()
    private val reported: MutableSet<String> = java.util.Collections.newSetFromMap(ConcurrentHashMap())

    private var poller: java.util.concurrent.ScheduledFuture<*>? = null
    private class Hold(val future: java.util.concurrent.ScheduledFuture<*>, val draft: PendingDraft)
    private val holds = ConcurrentHashMap<Int, Hold>()

    override fun onListenerConnected() {
        connected = true; instance = this; Scheduler.apply(this, AutopilotStore.get(this).load().digestMinutes); catchUp()
        poller?.cancel(false)
        poller = pool.scheduleWithFixedDelay({ try { poll() } catch (_: Throwable) { } }, POLL_SECONDS, POLL_SECONDS, TimeUnit.SECONDS)
    }
    override fun onListenerDisconnected() { connected = false; instance = null; poller?.cancel(false); poller = null }

    /**
     * Every [POLL_SECONDS] while Autopilot is on (and not paused), re-reads the notifications still in the shade, so a message whose
     * notification event was missed (listener hiccup, battery saver) is still picked up. Already-seen messages are skipped by [handle].
     */
    private fun poll() {
        val s = AutopilotStore.get(this).load()
        if (s.mode == AutopilotMode.OFF || s.paused) return
        var queued = 0
        for (sbn in activeNotifications.orEmpty().sortedByDescending { it.postTime }) {
            if (queued >= 10) break
            try { if (handle(sbn, AutopilotPolicy.DRAFT_AGE_MS)) queued++ } catch (_: Throwable) { }
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        try { handle(sbn) } catch (_: Throwable) { /* a malformed notification must never crash the listener */ }
    }

    /**
     * Answers what is already waiting: the newest unanswered conversations still in the notification shade. Runs when the listener
     * connects and when the user switches Autopilot on or resumes it. A conversation the user has read or answered has no notification left.
     */
    private fun catchUp() {
        try {
            var queued = 0
            for (sbn in activeNotifications.orEmpty().sortedByDescending { it.postTime }) {
                if (queued >= AutopilotPolicy.MAX_CATCH_UP) break
                try { if (handle(sbn, AutopilotPolicy.DRAFT_AGE_MS)) queued++ } catch (_: Throwable) { }
            }
        } catch (_: Throwable) { /* Android may refuse while the listener is reconnecting */ }
    }

    /** True when the notification was queued for a reply. */
    private fun handle(sbn: StatusBarNotification, maxAgeMs: Long = AutopilotPolicy.LIVE_AGE_MS): Boolean {
        if (sbn.packageName == packageName) return false
        val store = AutopilotStore.get(this)
        val settings = store.load()
        if (settings.mode == AutopilotMode.OFF || settings.paused) return false
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0 || n.category == Notification.CATEGORY_CALL || n.category == Notification.CATEGORY_PROGRESS) return false
        val action = n.actions?.firstOrNull { a -> a.remoteInputs?.any { it.allowFreeFormInput } == true }
        if (!AutopilotPolicy.worthReading(sbn.packageName in AutopilotApps.packages, n.category, action != null)) return false
        val msg = parse(n.extras) ?: return false
        val now = System.currentTimeMillis()
        val sentAt = if (msg.timeMs > 0) msg.timeMs else sbn.postTime
        if (now - sentAt > maxAgeMs) return false                                         // too old, or an old notification being re-posted
        val key = "${sbn.key}|${msg.timeMs}|${msg.text.hashCode()}"
        if (store.wasAnswered(key)) return false
        synchronized(seen) { if (!seen.add(key)) return false; if (seen.size > 300) seen.remove(seen.first()) }
        if (AutopilotPolicy.decide(settings, Incoming(msg.sender, msg.text, msg.isGroup)) is Decision.Ignore) return false
        RecentInbox.add(msg.sender, msg.text, now)
        val pkg = sbn.packageName
        val chat = sbn.key
        latest[chat] = key
        val stale = now - sentAt > AutopilotPolicy.CATCH_UP_AGE_MS                         // old messages are only ever drafted, never sent automatically
        pool.execute { try { process(msg, action, pkg, key, chat, stale) } catch (_: Throwable) { } }
        return true
    }

    private fun process(msg: Parsed, action: Notification.Action?, packageName: String, key: String, chat: String, stale: Boolean) {
        val store = AutopilotStore.get(this)
        val decision = AutopilotPolicy.decide(store.load(), Incoming(msg.sender, msg.text, msg.isGroup))
        if (decision !is Decision.Draft) { return }
        val reply = try {
            ApiClient(KeyboardStore.forContext(this)).reply(ReplyRequest(UUID.randomUUID().toString(), msg.text.take(AutopilotPolicy.MAX_MESSAGE_CHARS), decision.tone, 1)).replies.firstOrNull()
        } catch (e: ApiFailure) { failed(key, msg.sender, e.message ?: "Could not write a draft", retry = e is ApiFailure.Offline || e is ApiFailure.Server, setup = e is ApiFailure.NotLinked || e is ApiFailure.ConsentRequired); return }
        catch (_: Exception) { failed(key, msg.sender, "Could not write a draft", retry = true); return }
        attempts.remove(key)
        if (reply.isNullOrBlank()) return
        val current = store.load()                                                           // the user may have paused or switched it off meanwhile
        if (current.mode == AutopilotMode.OFF || current.paused) return
        val warning = if (AutopilotPolicy.draftAddsNoDetails(msg.text, reply)) "" else "This draft mentions details that were not in their message. Check them before sending."
        val label = AutopilotApps.labels[packageName] ?: appLabel(packageName)
        val draft = PendingDraft(Notifier.newId(), action, msg.sender, msg.text, reply, packageName, label, warning)
        if (decision.auto && !stale && current.mode == AutopilotMode.AUTO && action != null && warning.isEmpty()) deliver(draft, key, chat, false) else post(draft)
    }

    /**
     * A reply that could not be written. When A-Zee was unreachable or failed, the message is forgotten as "seen" so the next 30-second
     * check tries it again (up to [MAX_ATTEMPTS] times); only the last failure is logged, so a short outage does not fill the activity list.
     */
    private fun failed(key: String, sender: String, note: String, retry: Boolean, setup: Boolean = false) {
        if (setup) {                                                                          // the keyboard isn't connected / AI replies are off: say so once, then wait quietly until the user fixes it
            if (reported.add(key)) AutopilotStore.get(this).log("error", sender, note)
            synchronized(seen) { seen.remove(key) }
            if (reported.size > 300) reported.clear()
            return
        }
        val n = if (retry) attempts.merge(key, 1, Int::plus) ?: 1 else MAX_ATTEMPTS
        if (n < MAX_ATTEMPTS) { synchronized(seen) { seen.remove(key) }; return }
        attempts.remove(key)
        AutopilotStore.get(this).log("error", sender, if (retry) "$note (tried $n times)" else note)
    }

    /** Sends an automatic reply now, or once the conversation's minute is up. Falls back to a draft when it cannot be sent. */
    private fun deliver(d: PendingDraft, key: String, chat: String, waited: Boolean, confirmed: Boolean = false) {
        if (latest[chat] != key) return                                                      // a follow-up arrived; its reply covers this one
        val store = AutopilotStore.get(this)
        val now = store.load()
        if (now.mode == AutopilotMode.OFF || now.paused) return
        // After waiting, the message must still be unread: the user may have answered it themselves.
        if (waited && activeNotifications.orEmpty().none { it.key == chat }) return
        if (now.mode == AutopilotMode.AUTO) {
            // The user's own rules always win: never-answer list and quiet hours turn an automatic reply into an ordinary draft.
            if (AutopilotPolicy.neverAuto(now, d.sender) || AutopilotPolicy.quietNow(now)) { post(d); return }
            val wait = AutoSendLimiter.waitMs(d.sender, System.currentTimeMillis())
            if (wait > 0) { pool.schedule({ try { deliver(d, key, chat, true, confirmed) } catch (_: Throwable) { } }, wait + 500, TimeUnit.MILLISECONDS); return }
            if (!confirmed && now.undoSeconds > 0) { holdForUndo(d, key, chat, now.undoSeconds); return }
            if (AutoSendLimiter.allow(d.sender, System.currentTimeMillis()) && Notifier.autoSend(this, d.action!!, d.sender, d.reply, d.appLabel)) { store.markAnswered(key); return }
        }
        post(d)
    }

    /** Holds an automatic reply for [seconds] with an Undo button; afterwards it is checked again and sent, or kept as a draft if anything changed. */
    private fun holdForUndo(d: PendingDraft, key: String, chat: String, seconds: Int) {
        Notifier.postUndo(this, d, seconds)
        val future = pool.schedule({
            try {
                if (holds.remove(d.id) == null) return@schedule                           // undone meanwhile
                Notifier.cancel(this, d.id)
                deliver(d, key, chat, true, confirmed = true)
            } catch (_: Throwable) { }
        }, seconds.toLong(), TimeUnit.SECONDS)
        holds[d.id] = Hold(future, d)
    }

    /** The user tapped Undo: nothing is sent, and the reply stays as a draft to review. */
    private fun undoHold(id: Int) {
        val hold = holds.remove(id) ?: return
        hold.future.cancel(false)
        val d = hold.draft
        AutopilotStore.get(this).log("drafted", d.sender, "Undone, kept as a draft · ${d.appLabel}")
        Notifier.postDraft(this, d)
    }

    private fun post(d: PendingDraft) {
        AutopilotStore.get(this).log("drafted", d.sender, "Draft ready · ${d.appLabel}")
        Notifier.postDraft(this, d)
    }

    private fun appLabel(pkg: String): String = try { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() } catch (_: Exception) { "the app" }

    data class Parsed(val sender: String, val text: String, val timeMs: Long, val isGroup: Boolean)

    @Suppress("DEPRECATION")
    private fun parse(e: Bundle): Parsed? {
        val title = e.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val group = e.getBoolean("android.isGroupConversation", false)
        val history = e.getParcelableArray("android.messages")?.mapNotNull { it as? Bundle }.orEmpty()
        val text = if (history.isEmpty()) e.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()
        else AutopilotPolicy.unanswered(history.map { Line(it.getCharSequence("text")?.toString().orEmpty(), fromUser(it)) })
        if (text.isEmpty() || title.isEmpty()) return null                                   // empty also when the last line is the user's own
        return Parsed(title, text, history.lastOrNull()?.getLong("time") ?: 0L, group)
    }

    /** In a chat notification the user's own lines carry no sender at all, or are labelled "You". */
    private fun fromUser(line: Bundle): Boolean {
        val who = line.getCharSequence("sender")?.toString()?.trim()
        if (who == null) return !line.containsKey("sender_person")
        return who.equals("you", true) || who.equals("me", true)
    }

    companion object {
        const val POLL_SECONDS = 30L
        const val MAX_ATTEMPTS = 5
        @Volatile var connected = false
        @Volatile private var instance: AzNotificationListener? = null
        /** Called after the user changes Autopilot; does nothing when it is off, paused or not connected. */
        fun catchUpNow() { instance?.catchUp() }
        /** True when an undo was pending for [id] and has been cancelled. */
        fun undo(id: Int): Boolean { val l = instance ?: return false; val had = l.holds.containsKey(id); l.undoHold(id); return had }
    }
}

/** Handles Dismiss on a draft notification, and the scheduled reminder. */
class AutopilotReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        when (intent.action) {
            "dismiss" -> Notifier.reviewDismiss(ctx, intent.getIntExtra("id", 0))
            "undo" -> AzNotificationListener.undo(intent.getIntExtra("id", 0)).also { if (!it) Notifier.cancel(ctx, intent.getIntExtra("id", 0)) }
            "digest" -> remind(ctx, AutopilotStore.get(ctx))
        }
    }

    /** A reminder only when there is something to review. It never contains message text on the lock screen. */
    private fun remind(ctx: Context, store: AutopilotStore) {
        val s = store.load()
        if (s.mode == AutopilotMode.OFF || s.paused || s.digestMinutes == 0 || AutopilotPolicy.quietNow(s)) return
        val now = System.currentTimeMillis()
        val since = store.lastDigestMs.takeIf { it > 0 } ?: (now - s.digestMinutes * 60_000L)
        val msgs = RecentInbox.since(since)
        val log = store.readLog()
        val drafts = (0 until log.length()).count { log.getJSONObject(it).let { e -> e.optLong("t") >= since && e.optString("action") == "drafted" } }
        store.lastDigestMs = now
        if (msgs.isEmpty() && drafts == 0) return
        Notifier.postCheckIn(ctx, "AZLinqext check-in", "${msgs.size} new message${if (msgs.size == 1) "" else "s"} · $drafts draft${if (drafts == 1) "" else "s"} to review\n" + RecentInbox.digest(msgs))
    }
}

/** The check-in reminder. Inexact on purpose: Android may shift it a little to save battery. */
object Scheduler {
    fun apply(ctx: Context, minutes: Int) {
        val alarms = ctx.getSystemService(AlarmManager::class.java) ?: return
        val pending = PendingIntent.getBroadcast(ctx, 7001, Intent(ctx, AutopilotReceiver::class.java).setAction("digest"), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        alarms.cancel(pending)
        if (minutes <= 0) return
        val every = minutes * 60_000L
        alarms.setInexactRepeating(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + every, every, pending)
    }
}
