package expo.modules.backgroundlink

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * A foreground service that holds no work of its own: while it runs, Android
 * keeps the app's process alive in the background, so the JS session keeps
 * its backend links open and posts conversation alerts as local
 * notifications. TodeX has no push service (no Google services needed).
 *
 * Type `remoteMessaging` (Android 14+): the service relays messages from a
 * remote party (the agent's backend) to this device, which is that type's
 * purpose. It has no runtime prerequisite and no time limit. `dataSync` was
 * ruled out: Android 15 caps it at 6 hours a day and stops it with
 * `onTimeout`, which would silently end delivery overnight; `specialUse`
 * would need a free-form Play Console justification for the same behaviour.
 *
 * Its ongoing notification says it runs and carries a Stop action, which
 * stops the service and tells the app (`onStop`), which turns background
 * delivery off until the user turns it on again in Settings.
 */
class BackgroundLinkService : Service() {
  companion object {
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val EXTRA_STOP_LABEL = "stopLabel"
    private const val ACTION_STOP = "expo.modules.backgroundlink.STOP"
    private const val CHANNEL_ID = "todex-background-link"
    private const val NOTIFICATION_ID = 7345

    @Volatile var running = false
    @Volatile var onUserStop: (() -> Unit)? = null
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      running = false
      onUserStop?.invoke()
      stopForegroundCompat()
      stopSelf()
      return START_NOT_STICKY
    }
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "TodeX"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: ""
    val stopLabel = intent?.getStringExtra(EXTRA_STOP_LABEL) ?: "Stop"
    val notification = buildNotification(title, text, stopLabel)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    running = true
    // Not restarted after the system kills the process: the JS session that
    // does the work would not be running in a restarted, empty process.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    super.onDestroy()
  }

  private fun stopForegroundCompat() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
  }

  private fun buildNotification(title: String, text: String, stopLabel: String): Notification {
    val immutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val stop = PendingIntent.getService(
      this,
      0,
      Intent(this, BackgroundLinkService::class.java).setAction(ACTION_STOP),
      immutable or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val launch = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, immutable or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = getSystemService(NotificationManager::class.java)
      // Low importance: no sound or heads-up for a status that never changes.
      manager?.createNotificationChannel(NotificationChannel(CHANNEL_ID, title, NotificationManager.IMPORTANCE_LOW))
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    }
    builder
      .setContentTitle(title)
      .setContentText(text)
      .setSmallIcon(applicationInfo.icon)
      .setOngoing(true)
      .setShowWhen(false)
      .addAction(Notification.Action.Builder(null, stopLabel, stop).build())
    if (launch != null) builder.setContentIntent(launch)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    return builder.build()
  }
}
