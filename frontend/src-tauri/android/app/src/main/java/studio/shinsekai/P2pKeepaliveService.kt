package studio.shinsekai

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat

/**
 * Foreground keepalive service that preserves the Iroh P2P QUIC tunnel,
 * local loopback proxy, and embedded bridge while Shinsekai runs in the background.
 */
class P2pKeepaliveService : Service() {
  companion object {
    private const val TAG = "ShinsekaiP2pKeepalive"
    private const val CHANNEL_ID = "shinsekai_p2p_keepalive"
    private const val NOTIFICATION_ID = 41021

    const val ACTION_START = "studio.shinsekai.action.P2P_KEEPALIVE_START"
    const val ACTION_STOP = "studio.shinsekai.action.P2P_KEEPALIVE_STOP"
    const val EXTRA_PEER_NAME = "peer_name"
    const val EXTRA_PATH_TYPE = "path_type"

    // The wake lock is taken with a finite timeout and renewed well before it expires, so a
    // long-lived session keeps the CPU awake while a crashed service can never hold it forever.
    private const val WAKE_LOCK_TIMEOUT_MS = 12L * 60L * 60L * 1000L
    private const val WAKE_LOCK_RENEW_MS = 6L * 60L * 60L * 1000L

    @Volatile
    var isRunning: Boolean = false
      private set

    /** Raw values only: the notification text is built from Android resources in the system locale. */
    fun start(context: Context, peerName: String? = null, pathType: String? = null) {
      val intent = Intent(context, P2pKeepaliveService::class.java).apply {
        action = ACTION_START
        if (!peerName.isNullOrBlank()) putExtra(EXTRA_PEER_NAME, peerName)
        if (!pathType.isNullOrBlank()) putExtra(EXTRA_PATH_TYPE, pathType)
      }
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (t: Throwable) {
        Log.w(TAG, "Unable to start P2P keepalive foreground service", t)
      }
    }

    fun stop(context: Context) {
      try {
        context.stopService(Intent(context, P2pKeepaliveService::class.java))
      } catch (t: Throwable) {
        Log.w(TAG, "Unable to stop P2P keepalive foreground service", t)
      }
    }
  }

  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null
  private val renewHandler = Handler(Looper.getMainLooper())
  private val renewWakeLock = object : Runnable {
    override fun run() {
      acquireLocks()
      renewHandler.postDelayed(this, WAKE_LOCK_RENEW_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelf()
      return START_NOT_STICKY
    }
    val peerName = intent?.getStringExtra(EXTRA_PEER_NAME)?.takeIf { it.isNotBlank() }
      ?: getString(R.string.shinsekai_p2p_peer_fallback)
    val title = getString(R.string.shinsekai_p2p_notification_title, peerName)
    val text = when (intent?.getStringExtra(EXTRA_PATH_TYPE)) {
      "direct", "lan" -> getString(R.string.shinsekai_p2p_notification_text_direct)
      "relay" -> getString(R.string.shinsekai_p2p_notification_text_relay)
      else -> getString(R.string.shinsekai_p2p_notification_text)
    }

    val notification = buildNotification(title, text)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        // specialUse has no daily runtime cap (dataSync is limited to 6h/day on Android 15+).
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      acquireLocks()
      renewHandler.removeCallbacks(renewWakeLock)
      renewHandler.postDelayed(renewWakeLock, WAKE_LOCK_RENEW_MS)
      isRunning = true
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to enter foreground for P2P keepalive", t)
      isRunning = false
      stopSelf()
      return START_NOT_STICKY
    }
    return START_STICKY
  }

  override fun onDestroy() {
    isRunning = false
    renewHandler.removeCallbacks(renewWakeLock)
    releaseLocks()
    super.onDestroy()
  }

  private fun acquireLocks() {
    try {
      if (wakeLock == null) {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Shinsekai:P2pKeepalive")?.apply {
          setReferenceCounted(false)
        }
      }
      // Non-reference-counted: acquiring again while held resets the timeout instead of stacking.
      wakeLock?.acquire(WAKE_LOCK_TIMEOUT_MS)
    } catch (t: Throwable) {
      Log.w(TAG, "Failed to acquire partial wake lock", t)
    }

    try {
      if (wifiLock == null) {
        val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
          @Suppress("DEPRECATION")
          WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        wifiLock = wm?.createWifiLock(mode, "Shinsekai:P2pWifiLock")?.apply {
          setReferenceCounted(false)
        }
      }
      if (wifiLock?.isHeld == false) {
        wifiLock?.acquire()
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Failed to acquire Wi-Fi lock", t)
    }
  }

  private fun releaseLocks() {
    try {
      if (wakeLock?.isHeld == true) {
        wakeLock?.release()
      }
    } catch (_: Throwable) {
    }
    wakeLock = null

    try {
      if (wifiLock?.isHeld == true) {
        wifiLock?.release()
      }
    } catch (_: Throwable) {
    }
    wifiLock = null
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = getSystemService(NotificationManager::class.java) ?: return
      val existing = manager.getNotificationChannel(CHANNEL_ID)
      if (existing == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          getString(R.string.shinsekai_p2p_channel_name),
          NotificationManager.IMPORTANCE_LOW,
        ).apply {
          description = getString(R.string.shinsekai_p2p_channel_desc)
          setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
      }
    }
  }

  private fun buildNotification(title: String, text: String): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags)

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(title)
      .setContentText(text)
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(pendingIntent)
      .build()
  }
}
