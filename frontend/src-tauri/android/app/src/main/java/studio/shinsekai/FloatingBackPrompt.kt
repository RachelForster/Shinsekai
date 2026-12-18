package studio.shinsekai

import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

/**
 * Pressing Back in a chat asks once whether to keep the character floating: besides the chat's own floating
 * button, the one other way into floating mode. Home and recents don't come through here (they never did:
 * Back was not counted as leaving, so floating never showed for it).
 */
class FloatingBackPrompt(
  private val activity: AppCompatActivity,
  private val shouldAsk: () -> Boolean,
  private val enterFloating: () -> Unit,
) {
  private var dialog: AlertDialog? = null

  private val callback = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      if (shouldAsk()) ask() else passOn()
    }
  }

  /**
   * Puts this handler in front of the others (the page's history, leaving the app). Call again once the page
   * is up, as handlers added later would otherwise go first.
   */
  fun attach() {
    callback.remove()
    activity.onBackPressedDispatcher.addCallback(activity, callback)
  }

  /** Hands this press to the next handler: back in the page's history, or out of the app. */
  private fun passOn() {
    callback.isEnabled = false
    try {
      activity.onBackPressedDispatcher.onBackPressed()
    } finally {
      callback.isEnabled = true
    }
  }

  private fun ask() {
    if (dialog?.isShowing == true || activity.isFinishing) return
    dialog = AlertDialog.Builder(activity)
      .setTitle(R.string.shinsekai_floating_ask_title)
      .setMessage(R.string.shinsekai_floating_ask_message)
      .setPositiveButton(R.string.shinsekai_floating_ask_float) { _, _ -> enterFloating() }
      .setNegativeButton(R.string.shinsekai_floating_ask_back) { _, _ -> passOn() }
      .setOnDismissListener { dialog = null }
      .show()
  }
}
