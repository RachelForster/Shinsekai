package studio.shinsekai

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.view.Gravity
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Android system-overlay floating companion service (TYPE_APPLICATION_OVERLAY).
 * Keeps a draggable miniature character avatar + latest reply bubble floating above other apps
 * while Shinsekai is in the background. It has no close control of its own and it does not end when
 * the user comes back: the overlay is only parked while the app is on screen, the service (and so the
 * app's process) staying in the foreground. It ends when the chat is ended in the app
 * (see [MainActivity]). It can be dragged anywhere and settles against the nearer screen edge.
 */
class FloatingCompanionService : Service() {
  companion object {
    private const val TAG = "ShinsekaiFloating"
    private const val CHANNEL_ID = "shinsekai_floating_companion"
    private const val NOTIFICATION_ID = 41022
    private const val BUBBLE_VISIBLE_MS = 12_000L

    const val ACTION_SHOW = "studio.shinsekai.action.FLOATING_SHOW"
    const val ACTION_UPDATE = "studio.shinsekai.action.FLOATING_UPDATE"
    const val ACTION_HIDE = "studio.shinsekai.action.FLOATING_HIDE"
    const val ACTION_PARK = "studio.shinsekai.action.FLOATING_PARK"

    const val EXTRA_CHARACTER_NAME = "character_name"
    const val EXTRA_SPRITE_URL = "sprite_url"
    const val EXTRA_SPEECH_TEXT = "speech_text"

    @Volatile
    var isVisible: Boolean = false
      private set

    /** The service is up (overlay shown or parked) and already in the foreground. */
    @Volatile
    var isRunning: Boolean = false
      private set

    /**
     * Closed by [hide] before the asynchronous stop, so a streamed update arriving while the
     * service is still shutting down cannot start it again.
     */
    @Volatile
    private var acceptingUpdates: Boolean = false

    fun canDrawOverlays(context: Context): Boolean {
      return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
    }

    fun show(context: Context, characterName: String, spriteUrl: String, speechText: String) {
      if (!canDrawOverlays(context)) {
        return
      }
      acceptingUpdates = true
      val intent = Intent(context, FloatingCompanionService::class.java).apply {
        action = ACTION_SHOW
        putExtra(EXTRA_CHARACTER_NAME, characterName)
        putExtra(EXTRA_SPRITE_URL, spriteUrl)
        putExtra(EXTRA_SPEECH_TEXT, speechText)
      }
      try {
        // Already in the foreground (parked): a plain start brings the overlay back.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !isRunning) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (t: Throwable) {
        Log.w(TAG, "Unable to start FloatingCompanionService", t)
      }
    }

    /** Takes the overlay off the screen while the app is in front; the service stays in the foreground. */
    fun park(context: Context) {
      if (!isRunning) return
      try {
        context.startService(Intent(context, FloatingCompanionService::class.java).apply { action = ACTION_PARK })
      } catch (t: Throwable) {
        Log.w(TAG, "Unable to park the floating overlay", t)
      }
    }

    fun updateIfVisible(context: Context, characterName: String, spriteUrl: String, speechText: String) {
      if (!isVisible || !acceptingUpdates) return
      val intent = Intent(context, FloatingCompanionService::class.java).apply {
        action = ACTION_UPDATE
        putExtra(EXTRA_CHARACTER_NAME, characterName)
        putExtra(EXTRA_SPRITE_URL, spriteUrl)
        putExtra(EXTRA_SPEECH_TEXT, speechText)
      }
      try {
        context.startService(intent)
      } catch (_: Throwable) {
      }
    }

    fun hide(context: Context) {
      acceptingUpdates = false
      try {
        context.stopService(Intent(context, FloatingCompanionService::class.java))
      } catch (_: Throwable) {
      }
    }
  }

  private var windowManager: WindowManager? = null
  private var overlay: FloatingBubbleView? = null
  private var lastLoadedUrl: String = ""

  /** The avatar last loaded, put back on the overlay when it shows again after being parked. */
  private var lastAvatar: Bitmap? = null
  private var lastSpeech: String = ""


  /** The bubble folds away after a while; a new line brings it back. */
  private val hideBubble = Runnable { overlay?.showBubble(false) }

  private var dock: FloatingDockController? = null

  /** A line arrived, or the bubble was out, while the overlay was being dragged: show it after the drop. */
  private var bubbleAfterDrag: Boolean = false

  private val mainHandler = Handler(Looper.getMainLooper())
  private val imageExecutor = Executors.newSingleThreadExecutor()

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    ensureNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_HIDE -> {
        removeOverlayView()
        stopSelf()
        return START_NOT_STICKY
      }
      ACTION_PARK -> {
        mainHandler.post { removeOverlayView() }
        return START_STICKY
      }
      ACTION_UPDATE -> if (!acceptingUpdates) {
        // An update queued before hide() must not resurrect the overlay.
        stopSelf()
        return START_NOT_STICKY
      }
    }
    if (!canDrawOverlays(this)) {
      stopSelf()
      return START_NOT_STICKY
    }

    val charName = intent?.getStringExtra(EXTRA_CHARACTER_NAME).orEmpty().ifBlank { "Shinsekai" }
    val spriteUrl = intent?.getStringExtra(EXTRA_SPRITE_URL).orEmpty()
    val speechText = intent?.getStringExtra(EXTRA_SPEECH_TEXT).orEmpty()

    try {
      val notification = buildNotification(charName)
      if (isRunning) {
        // Already in the foreground (the overlay was parked): only the notification changes. Starting it again
        // could be refused in the background, which used to stop the service and end floating mode.
        getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, notification)
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to promote floating overlay to foreground", t)
      stopSelf()
      return START_NOT_STICKY
    }
    isRunning = true

    mainHandler.post {
      ensureOverlayView()
      bindOverlayContent(charName, spriteUrl, speechText)
    }
    return START_STICKY
  }

  override fun onDestroy() {
    isVisible = false
    isRunning = false
    mainHandler.post { removeOverlayView() }
    imageExecutor.shutdownNow()
    super.onDestroy()
  }

  private fun ensureOverlayView() {
    if (overlay != null) return
    val wm = windowManager ?: return

    val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.END
    }

    val view = FloatingBubbleView(this)
    dock = FloatingDockController(
      this,
      view,
      params,
      relayout = { updateLayout(view, params) },
      openApp = ::bringAppToFront,
      onDragChanged = ::onDragChanged,
    ).apply {
      restore()
      attach()
    }

    try {
      wm.addView(view.root, params)
      overlay = view
      lastAvatar?.let(view::setAvatar)
      isVisible = true
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to attach floating overlay view", t)
      stopSelf()
    }
  }

  private fun updateLayout(view: FloatingBubbleView, lp: WindowManager.LayoutParams) {
    try {
      windowManager?.updateViewLayout(view.root, lp)
    } catch (_: Throwable) {
    }
  }

  private fun bindOverlayContent(characterName: String, spriteUrl: String, speechText: String) {
    val view = overlay ?: return
    val cleanSpeech = speechText.trim()
    view.setContent(characterName, cleanSpeech)
    if (cleanSpeech != lastSpeech) {
      lastSpeech = cleanSpeech
      revealBubble(view, cleanSpeech.isNotEmpty())
    }
    if (spriteUrl.isNotBlank() && spriteUrl != lastLoadedUrl) {
      lastLoadedUrl = spriteUrl
      loadSpriteBitmapAsync(spriteUrl)
    }
  }

  private fun revealBubble(view: FloatingBubbleView, visible: Boolean) {
    mainHandler.removeCallbacks(hideBubble)
    if (dock?.dragging == true) {
      bubbleAfterDrag = visible
      return
    }
    view.showBubble(visible)
    if (visible) {
      mainHandler.postDelayed(hideBubble, BUBBLE_VISIBLE_MS)
    }
  }

  private fun onDragChanged(dragging: Boolean) {
    val view = overlay ?: return
    if (dragging) {
      mainHandler.removeCallbacks(hideBubble)
      bubbleAfterDrag = view.bubble.isShown
      view.showBubble(false)
      return
    }
    val show = bubbleAfterDrag
    bubbleAfterDrag = false
    if (show) revealBubble(view, true)
  }

  private fun loadSpriteBitmapAsync(urlString: String) {
    if (urlString.startsWith("data:image/")) {
      imageExecutor.execute { decodeDataUrlSprite(urlString) }
      return
    }
    if (!urlString.startsWith("http://") && !urlString.startsWith("https://")) {
      return
    }
    imageExecutor.execute {
      var conn: HttpURLConnection? = null
      try {
        conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
          connectTimeout = 4000
          readTimeout = 5000
          doInput = true
        }
        if (conn.responseCode in 200..299) {
          conn.inputStream.use { stream ->
            val decoded = BitmapFactory.decodeStream(stream)
            if (decoded != null) {
              val scaled = scaleDownBitmap(decoded, 256)
              mainHandler.post {
                applyAvatar(scaled)
              }
            }
          }
        }
      } catch (t: Throwable) {
        Log.d(TAG, "Floating sprite fetch skipped: ${t.message}")
      } finally {
        conn?.disconnect()
      }
    }
  }

  /** Decodes the downscaled `data:image/...;base64,` thumbnail prepared by the WebView. */
  private fun decodeDataUrlSprite(dataUrl: String) {
    try {
      val comma = dataUrl.indexOf(',')
      if (comma < 0 || !dataUrl.substring(0, comma).endsWith(";base64")) return
      val bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT)
      val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return
      val scaled = scaleDownBitmap(decoded, 256)
      mainHandler.post { applyAvatar(scaled) }
    } catch (t: Throwable) {
      Log.d(TAG, "Floating sprite data URL skipped: ${t.message}")
    }
  }

  private fun applyAvatar(bitmap: Bitmap) {
    lastAvatar = bitmap
    overlay?.setAvatar(bitmap)
  }

  private fun scaleDownBitmap(src: Bitmap, maxDim: Int): Bitmap {
    val w = src.width
    val h = src.height
    if (w <= maxDim && h <= maxDim) return src
    val ratio = maxDim.toFloat() / maxOf(w, h).toFloat()
    val nw = (w * ratio).toInt().coerceAtLeast(1)
    val nh = (h * ratio).toInt().coerceAtLeast(1)
    return Bitmap.createScaledBitmap(src, nw, nh, true)
  }

  private fun bringAppToFront() {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_SINGLE_TOP or
        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    try {
      startActivity(openIntent)
    } catch (t: Throwable) {
      Log.w(TAG, "Unable to reopen MainActivity from floating overlay", t)
    }
  }

  private fun removeOverlayView() {
    val view = overlay
    overlay = null
    dock = null
    lastSpeech = ""
    bubbleAfterDrag = false
    isVisible = false
    mainHandler.removeCallbacks(hideBubble)
    if (view != null) {
      try {
        windowManager?.removeView(view.root)
      } catch (_: Throwable) {
      }
    }
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val manager = getSystemService(NotificationManager::class.java) ?: return
      if (manager.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(
          CHANNEL_ID,
          getString(R.string.shinsekai_floating_channel_name),
          NotificationManager.IMPORTANCE_LOW,
        ).apply {
          description = getString(R.string.shinsekai_floating_channel_desc)
          setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
      }
    }
  }

  private fun buildNotification(characterName: String): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    }
    val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val pendingIntent = PendingIntent.getActivity(this, 1, openIntent, pendingFlags)

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(getString(R.string.shinsekai_floating_notification_title, characterName))
      .setContentText(getString(R.string.shinsekai_floating_notification_text))
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(pendingIntent)
      .build()
  }
}
