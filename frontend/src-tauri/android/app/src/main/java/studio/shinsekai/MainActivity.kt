package studio.shinsekai

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.system.Os
import android.util.Log
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import kotlin.math.roundToInt

class MainActivity : TauriActivity() {
  companion object {
    private val bridgeLock = Any()
    private const val NOTIFICATION_PERMISSION_REQUEST = 41020

    @Volatile
    private var bridgePort: Int? = null

    @Volatile
    private var bridgeToken: String? = null

    /**
     * Floating mode is on: entered from the chat toolbar, or by leaving a chat with the auto setting on. It
     * lasts until the chat is ended in the app; coming back to the app only parks the overlay.
     */
    @Volatile
    private var floatingSessionActive: Boolean = false

    /** How long the chat page may be gone before that counts as the chat being ended (not a re-render). */
    private const val CHAT_LEFT_GRACE_MS = 1_500L

    @Volatile
    private var latestCharacterName: String = "Shinsekai"

    @Volatile
    private var latestSpriteUrl: String = ""

    @Volatile
    private var latestSpeechText: String = ""

    private const val PREFS_NAME = "shinsekai_floating"
    private const val PREF_AUTO_ON_LEAVE = "auto_on_leave"

    /** A chat stage is on screen in the WebView (set by the page); auto floating only stands in for it. */
    @Volatile
    private var chatStageActive: Boolean = false

    /** A sheet or dialog is open in the page and Back closes it, so the floating question stands aside. */
    @Volatile
    private var pageClosesOnBack: Boolean = false

    /** Asked at most once per process: a denial must not turn every connection update into a new prompt. */
    @Volatile
    private var notificationPermissionRequested: Boolean = false
  }

  private val mainHandler = Handler(Looper.getMainLooper())

  /** Between onStart and onStop: the app is on screen. */
  @Volatile
  private var started: Boolean = false

  /** The page's renderer process is gone; its WebView cannot be used again, so the app starts over. */
  @Volatile
  private var rendererLost: Boolean = false

  /** The chat page went away while the app is on screen: the user ended the chat, and floating mode with it. */
  private val endFloatingIfChatLeft = Runnable {
    if (!chatStageActive && started && floatingSessionActive) {
      floatingSessionActive = false
      FloatingCompanionService.hide(this)
    }
  }

  /** Back in a chat asks whether to float; see [FloatingBackPrompt]. */
  private val backPrompt = FloatingBackPrompt(
    this,
    shouldAsk = { chatStageActive && !pageClosesOnBack && !floatingSessionActive && !rendererLost },
    enterFloating = { enterFloatingMode() },
  )

  override fun onCreate(savedInstanceState: Bundle?) {
    ensureEmbeddedPythonBridge()
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    watchKeyboardInsets()
  }

  /** The page's WebView, for keyboard height reports. */
  private var pageWebView: WebView? = null

  /** Keyboard height above the navigation bar in CSS px, as last reported to the page. */
  @Volatile
  private var keyboardInsetCss: Int = 0

  /**
   * The phone chat stage lays the keyboard over the page (VirtualKeyboard.overlaysContent), which the WebView
   * honours without reporting the keyboard's size. The window insets carry it, so pass it on to the page.
   */
  private fun watchKeyboardInsets() {
    val content = window.decorView.findViewById<View>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
      reportKeyboardInset((ime - bars).coerceAtLeast(0))
      // Observe only: the views below still get the insets as before.
      ViewCompat.onApplyWindowInsets(view, insets)
    }
    ViewCompat.requestApplyInsets(content)
  }

  private fun reportKeyboardInset(px: Int) {
    if (rendererLost) return
    val css = (px / resources.displayMetrics.density).roundToInt()
    if (css == keyboardInsetCss) return
    keyboardInsetCss = css
    pageWebView?.evaluateJavascript(
      "window.dispatchEvent(new CustomEvent('shinsekai:keyboard-inset',{detail:$css}));",
      null,
    )
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    pageWebView = webView
    RendererGuard.install(webView, ::onRendererGone)
    backPrompt.attach()
    try {
      webView.addJavascriptInterface(ShinsekaiAndroidBridge(this), "ShinsekaiAndroid")
      Log.i("ShinsekaiAndroid", "Attached ShinsekaiAndroid JS bridge to WebView")
    } catch (t: Throwable) {
      Log.w("ShinsekaiAndroid", "Failed to attach ShinsekaiAndroid JS bridge", t)
    }
  }

  @Volatile
  private var resumed: Boolean = false

  /** Set by [onUserLeaveHint]: the user left on purpose (Home, recents), not for a dialog or a permission screen. */
  private var userLeaving: Boolean = false

  private fun autoFloatOnLeave(): Boolean =
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(PREF_AUTO_ON_LEAVE, false)

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    userLeaving = true
  }

  override fun onResume() {
    super.onResume()
    resumed = true
  }

  override fun onPause() {
    resumed = false
    super.onPause()
  }

  override fun onStart() {
    super.onStart()
    started = true
    userLeaving = false
    if (rendererLost) {
      restartApp()
      return
    }
    if (floatingSessionActive) {
      // The chat itself is on screen again: the overlay steps aside, but floating mode goes on (its foreground
      // service keeps the app alive) until the chat is ended here.
      FloatingCompanionService.park(this)
      // The chat may have gone while the app was away; give the page a moment to show it again.
      if (!chatStageActive) mainHandler.postDelayed(endFloatingIfChatLeft, CHAT_LEFT_GRACE_MS)
    } else {
      // A leftover overlay, e.g. one the system restarted after the app's process was gone.
      FloatingCompanionService.hide(this)
    }
  }

  override fun onStop() {
    super.onStop()
    started = false
    mainHandler.removeCallbacks(endFloatingIfChatLeft)
    // Like a call bubble: with the setting on, leaving a chat on purpose shows the overlay by itself.
    val autoFloat = userLeaving && chatStageActive && autoFloatOnLeave() && !isChangingConfigurations
    userLeaving = false
    if (autoFloat) floatingSessionActive = true
    if (floatingSessionActive && FloatingCompanionService.canDrawOverlays(this)) {
      FloatingCompanionService.show(
        this,
        latestCharacterName,
        latestSpriteUrl,
        latestSpeechText,
      )
    }
  }

  /** The page reports whether a chat is on screen; leaving it in the app ends floating mode. */
  private fun onChatStageActiveChanged(active: Boolean) {
    chatStageActive = active
    runOnUiThread {
      mainHandler.removeCallbacks(endFloatingIfChatLeft)
      if (active) {
        // The page's own back handling is in place by now; the question has to come before it.
        backPrompt.attach()
      } else {
        mainHandler.postDelayed(endFloatingIfChatLeft, CHAT_LEFT_GRACE_MS)
      }
    }
  }

  /** Shows the overlay and sends the app to the background; false while the overlay permission is missing. */
  private fun enterFloatingMode(): Boolean {
    if (!FloatingCompanionService.canDrawOverlays(this)) {
      requestOverlayPermission()
      return false
    }
    floatingSessionActive = true
    FloatingCompanionService.show(this, latestCharacterName, latestSpriteUrl, latestSpeechText)
    runOnUiThread {
      try {
        moveTaskToBack(true)
      } catch (_: Throwable) {
      }
    }
    return true
  }

  private fun onRendererGone(crashed: Boolean) {
    Log.w("ShinsekaiAndroid", "Page renderer gone (crashed=$crashed, onScreen=$started)")
    rendererLost = true
    pageWebView = null
    // In the background the app stays up (floating overlay, P2P keepalive); it starts over once it is opened.
    if (started) runOnUiThread { restartApp() }
  }

  private var restarting: Boolean = false

  private fun restartApp() {
    if (restarting) return
    restarting = true
    floatingSessionActive = false
    FloatingCompanionService.hide(this)
    AppRestartActivity.restart(this)
  }

  private fun ensureEmbeddedPythonBridge() {
    try {
      val (port, token) = synchronized(bridgeLock) {
        val cachedPort = bridgePort
        val cachedToken = bridgeToken
        if (cachedPort != null && !cachedToken.isNullOrEmpty()) {
          return@synchronized Pair(cachedPort, cachedToken)
        }
        if (!Python.isStarted()) {
          Python.start(AndroidPlatform(applicationContext))
        }
        val info = Python.getInstance()
          .getModule("mobile_bridge")
          .callAttr("start_bridge_server", filesDir.absolutePath)
        val port = info.callAttr("get", "port").toInt()
        val token = info.callAttr("get", "token").toString()
        bridgePort = port
        bridgeToken = token
        Pair(port, token)
      }
      Os.setenv("SHINSEKAI_MOBILE_BRIDGE_PORT", port.toString(), true)
      Os.setenv("SHINSEKAI_MOBILE_BRIDGE_TOKEN", token, true)
      Log.i("ShinsekaiPython", "Embedded Python bridge ready on http://127.0.0.1:$port")
    } catch (t: Throwable) {
      Log.e("ShinsekaiPython", "Failed to start embedded Python bridge", t)
    }
  }

  /** Android 13+ hides foreground-service notifications until POST_NOTIFICATIONS is granted. */
  private fun ensureNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    // Only prompt while the user is looking at the app; the keepalive service starts regardless.
    if (notificationPermissionRequested || !resumed) return
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
      PackageManager.PERMISSION_GRANTED
    ) {
      return
    }
    notificationPermissionRequested = true
    runOnUiThread {
      try {
        ActivityCompat.requestPermissions(
          this,
          arrayOf(Manifest.permission.POST_NOTIFICATIONS),
          NOTIFICATION_PERMISSION_REQUEST,
        )
      } catch (t: Throwable) {
        Log.w("ShinsekaiAndroid", "Failed to request notification permission", t)
      }
    }
  }

  private fun requestOverlayPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) return
    runOnUiThread {
      try {
        startActivity(
          Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")),
        )
      } catch (t: Throwable) {
        Log.w("ShinsekaiAndroid", "Failed to open overlay permission settings", t)
      }
    }
  }

  inner class ShinsekaiAndroidBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun isAvailable(): Boolean = true

    /** Opens an http(s) link in the system browser; inside the WebView it would replace the app with no way back. */
    @JavascriptInterface
    fun openExternalUrl(url: String?): Boolean {
      val target = url?.trim().orEmpty()
      if (!(target.startsWith("https://") || target.startsWith("http://"))) {
        return false
      }
      return try {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (t: Throwable) {
        Log.w("ShinsekaiAndroid", "No app can open the external link", t)
        false
      }
    }

    @JavascriptInterface
    fun setP2pKeepalive(active: Boolean, peerName: String?, pathType: String?) {
      if (active) {
        activity.ensureNotificationPermission()
        P2pKeepaliveService.start(activity, peerName, pathType)
      } else {
        P2pKeepaliveService.stop(activity)
      }
    }

    @JavascriptInterface
    fun isP2pKeepaliveRunning(): Boolean = P2pKeepaliveService.isRunning

    @JavascriptInterface
    fun updateFloatingState(characterName: String?, spriteUrl: String?, speechText: String?) {
      if (!characterName.isNullOrBlank()) {
        latestCharacterName = characterName.trim()
      }
      if (!spriteUrl.isNullOrBlank()) {
        latestSpriteUrl = spriteUrl.trim()
      }
      latestSpeechText = speechText?.trim().orEmpty()
      FloatingCompanionService.updateIfVisible(
        activity,
        latestCharacterName,
        latestSpriteUrl,
        latestSpeechText,
      )
    }

    @JavascriptInterface
    fun isFloatingAutoOnLeave(): Boolean = activity.autoFloatOnLeave()

    /** Saves the setting; returns false when the overlay permission still has to be granted (its screen opens). */
    @JavascriptInterface
    fun setFloatingAutoOnLeave(enabled: Boolean): Boolean {
      activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putBoolean(PREF_AUTO_ON_LEAVE, enabled)
        .apply()
      if (enabled && !FloatingCompanionService.canDrawOverlays(activity)) {
        activity.requestOverlayPermission()
        return false
      }
      return true
    }

    @JavascriptInterface
    fun setChatStageActive(active: Boolean) {
      activity.onChatStageActiveChanged(active)
    }

    @JavascriptInterface
    fun setPageClosesOnBack(active: Boolean) {
      pageClosesOnBack = active
    }

    /** The page's colours, not the system's, decide whether the icons of the status and navigation bars are light. */
    @JavascriptInterface
    fun setSystemBarsDark(dark: Boolean) {
      activity.mainHandler.post {
        WindowCompat.getInsetsController(activity.window, activity.window.decorView).apply {
          isAppearanceLightStatusBars = !dark
          isAppearanceLightNavigationBars = !dark
        }
        // Android 8 and 9 have a coloured navigation bar, set once from the system's own scheme by enableEdgeToEdge().
        if (Build.VERSION.SDK_INT in Build.VERSION_CODES.O..Build.VERSION_CODES.P) {
          @Suppress("DEPRECATION")
          activity.window.navigationBarColor =
            if (dark) Color.argb(0x80, 0x1b, 0x1b, 0x1b) else Color.argb(0xe6, 0xff, 0xff, 0xff)
        }
      }
    }

    /** Current keyboard height in CSS px; later changes arrive as the `shinsekai:keyboard-inset` window event. */
    @JavascriptInterface
    fun getKeyboardInset(): Int = activity.keyboardInsetCss

    /** Enters floating mini-avatar mode: shows the system overlay and sends the app to the background. */
    @JavascriptInterface
    fun showFloatingNow(): Boolean = activity.enterFloatingMode()
  }
}
