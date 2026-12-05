package studio.shinsekai

import android.os.Bundle
import android.system.Os
import android.util.Log
import androidx.activity.enableEdgeToEdge
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

class MainActivity : TauriActivity() {
  companion object {
    private val bridgeLock = Any()

    @Volatile
    private var bridgePort: Int? = null

    @Volatile
    private var bridgeToken: String? = null
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    ensureEmbeddedPythonBridge()
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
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
}
