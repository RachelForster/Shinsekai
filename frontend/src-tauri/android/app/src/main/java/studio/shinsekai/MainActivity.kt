package studio.shinsekai

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.system.Os
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

class MainActivity : TauriActivity() {
  companion object {
    private val bridgeLock = Any()
    private const val NOTIFICATION_PERMISSION_REQUEST = 41020

    @Volatile
    private var bridgePort: Int? = null

    @Volatile
    private var bridgeToken: String? = null

    @Volatile
    private var floatingCompanionEnabled: Boolean = false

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

    /** Asked at most once per process: a denial must not turn every connection update into a new prompt. */
    @Volatile
    private var notificationPermissionRequested: Boolean = false

    fun setFloatingCompanionEnabledFromNative(enabled: Boolean) {
      floatingCompanionEnabled = enabled
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    ensureEmbeddedPythonBridge()
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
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
    // Returning to the app ends floating mini-avatar mode; the user re-enters it from the chat toolbar.
    floatingCompanionEnabled = false
    userLeaving = false
    FloatingCompanionService.hide(this)
  }

  override fun onStop() {
    super.onStop()
    // Like a call bubble: with the setting on, leaving a chat on purpose shows the overlay by itself.
    val autoFloat = userLeaving && chatStageActive && autoFloatOnLeave() && !isChangingConfigurations
    userLeaving = false
    if ((floatingCompanionEnabled || autoFloat) && FloatingCompanionService.canDrawOverlays(this)) {
      FloatingCompanionService.show(
        this,
        latestCharacterName,
        latestSpriteUrl,
        latestSpeechText,
      )
    }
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
      chatStageActive = active
    }

    /** Enters floating mini-avatar mode: shows the system overlay and sends the app to the background. */
    @JavascriptInterface
    fun showFloatingNow(): Boolean {
      if (!FloatingCompanionService.canDrawOverlays(activity)) {
        activity.requestOverlayPermission()
        return false
      }
      floatingCompanionEnabled = true
      FloatingCompanionService.show(
        activity,
        latestCharacterName,
        latestSpriteUrl,
        latestSpeechText,
      )
      activity.runOnUiThread {
        try {
          activity.moveTaskToBack(true)
        } catch (_: Throwable) {
        }
      }
      return true
    }
  }
}
