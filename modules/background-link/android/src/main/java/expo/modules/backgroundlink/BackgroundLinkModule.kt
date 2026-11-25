package expo.modules.backgroundlink

import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Starts and stops `BackgroundLinkService`, the foreground service that keeps
 * the app process (and with it the JS session and its backend sockets)
 * running in the background. `onStop` fires when the user stops it from its
 * notification.
 */
class BackgroundLinkModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("BackgroundLink")

    Events("onStop")

    OnCreate {
      BackgroundLinkService.onUserStop = { sendEvent("onStop", mapOf<String, Any>()) }
    }

    OnDestroy {
      BackgroundLinkService.onUserStop = null
    }

    Function("isSupported") { true }

    Function("isRunning") { BackgroundLinkService.running }

    // Returns false when the system refused (Android 12+ refuses to start a
    // foreground service while the app is in the background).
    Function("start") { title: String, text: String, stopLabel: String ->
      val intent = Intent(context, BackgroundLinkService::class.java)
        .putExtra(BackgroundLinkService.EXTRA_TITLE, title)
        .putExtra(BackgroundLinkService.EXTRA_TEXT, text)
        .putExtra(BackgroundLinkService.EXTRA_STOP_LABEL, stopLabel)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
        // Counted as running from now: the service's onStartCommand follows asynchronously.
        BackgroundLinkService.running = true
        true
      } catch (error: RuntimeException) {
        Log.w("BackgroundLink", "Could not start the background link service", error)
        false
      }
    }

    Function("stop") {
      context.stopService(Intent(context, BackgroundLinkService::class.java))
      BackgroundLinkService.running = false
    }

    // iOS's background time; Android keeps a backgrounded process running
    // until it caches or freezes it, and has the service above for longer.
    Function("setBackgroundTime") { _: Boolean -> }
  }
}
