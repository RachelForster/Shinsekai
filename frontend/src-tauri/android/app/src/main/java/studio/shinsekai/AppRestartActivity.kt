package studio.shinsekai

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Process
import android.util.Log

/**
 * Starts the app over in a fresh process. Used once the page's renderer is gone: its WebView cannot load
 * again, and the page's runtime lives in this process. Runs in its own process (see the manifest), so it can
 * end the app's process and open the app again from the foreground.
 */
class AppRestartActivity : Activity() {
  companion object {
    private const val EXTRA_PID = "studio.shinsekai.extra.RESTART_PID"

    /** Call from a visible activity of the app's own process; the restart ends that process. */
    fun restart(activity: Activity) {
      try {
        activity.startActivity(
          Intent(activity, AppRestartActivity::class.java)
            .putExtra(EXTRA_PID, Process.myPid())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      } catch (t: Throwable) {
        Log.e("ShinsekaiAndroid", "Unable to restart the app", t)
      }
    }

    private fun launchIntent(context: Context): Intent? =
      context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val pid = intent.getIntExtra(EXTRA_PID, -1)
    if (pid > 0 && pid != Process.myPid()) Process.killProcess(pid)
    launchIntent(this)?.let(::startActivity)
    finish()
    Process.killProcess(Process.myPid())
  }
}
