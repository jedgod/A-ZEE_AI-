package expo.modules.azlinqext.ai

/**
 * Where the AI bar appears: every app (messaging, email, SMS, notes, browsers' text boxes and so on) except A-Zee itself,
 * where AZLinqext is just a plain keyboard. What is still never read is decided per text box by [FieldPolicy]: passwords,
 * email addresses, web addresses, names, numbers and incognito fields stay AI-free in every app.
 */
object SupportedApps {
    /** A-Zee's own package name: the app that hosts the keyboard never gets the AI bar. */
    const val OWN_PACKAGE = "com.azee.app"

    fun supports(packageName: String?): Boolean = !packageName.isNullOrBlank() && packageName != OWN_PACKAGE
}
