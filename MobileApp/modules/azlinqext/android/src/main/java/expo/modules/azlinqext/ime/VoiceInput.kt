package expo.modules.azlinqext.ime

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Tap-to-talk for the keyboard. The microphone opens only when the user taps Speak, listens once until they stop talking, and
 * closes again. There is no background or hot-word listening. The audio is handled by the phone's own speech service (usually
 * Google's); AZLinqext never receives or stores the audio, only the text that comes back, and sends that to A-Zee only after
 * the user has said it, exactly like typed text. Microphone permission is granted in the A-Zee app, never from the keyboard.
 */
class VoiceInput(private val context: Context, private val callback: Callback) {
    interface Callback {
        fun onListening()
        fun onHeard(text: String)
        fun onFailed(message: String)
        fun onStopped()
    }

    private var recognizer: SpeechRecognizer? = null
    var listening = false
        private set

    fun hasPermission() = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    fun available() = SpeechRecognizer.isRecognitionAvailable(context)

    /** Only called from the user's tap on Speak. */
    fun start() {
        if (listening) return
        val r = SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle?) {
                val said = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                end()
                if (said.isEmpty()) callback.onFailed("I didn't catch that. Tap Speak and try again") else callback.onHeard(said)
            }
            override fun onError(error: Int) {
                end()
                callback.onFailed(when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "I didn't hear anything. Tap Speak and try again"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Allow the microphone in the A-Zee app first"
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> "Voice input needs a connection right now"
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Voice input is busy. Try again in a moment"
                    else -> "Voice input isn't available right now"
                })
            }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        listening = true
        callback.onListening()
        try { r.startListening(intent) } catch (_: Exception) { end(); callback.onFailed("Voice input isn't available right now") }
    }

    /** The user tapped again, or the field/app changed: stop and close the microphone. */
    fun cancel() { if (listening) end() }

    private fun end() {
        val r = recognizer
        recognizer = null
        listening = false
        try { r?.cancel(); r?.destroy() } catch (_: Exception) { }
        callback.onStopped()
    }
}
