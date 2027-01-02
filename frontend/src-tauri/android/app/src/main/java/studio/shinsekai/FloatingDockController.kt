package studio.shinsekai

import android.content.Context
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import kotlin.math.abs

/**
 * Moves the floating companion. Any part of it can be dragged anywhere: the bubble folds away while it moves,
 * so the avatar can cross to the other side of the screen. Let go and it snaps to the edge on the side its
 * avatar is on, the bubble opening towards the middle of the screen. A tap opens the app. Nothing here closes
 * the overlay. Its place is remembered for the next time it shows.
 */
class FloatingDockController(
  private val context: Context,
  private val view: FloatingBubbleView,
  private val params: WindowManager.LayoutParams,
  private val relayout: () -> Unit,
  private val openApp: () -> Unit,
  private val onDragChanged: (dragging: Boolean) -> Unit,
) {
  companion object {
    private const val PREFS_NAME = "shinsekai_floating"
    private const val PREF_LEFT = "dock_left"
    private const val PREF_Y = "dock_y"
    private const val EDGE_MARGIN_DP = 6
    private const val DRAG_SLOP_DP = 6
    private const val DEFAULT_Y_DP = 140
    private const val BOTTOM_RESERVE_DP = 96

    /** Which edge a window centred at [centerX] belongs to, on a screen [screenWidth] wide. */
    fun dockLeftFor(centerX: Int, screenWidth: Int): Boolean = centerX * 2 < screenWidth

    /** The window's horizontal centre, from its offset to the edge it is anchored at. */
    fun windowCenterX(anchoredLeft: Boolean, offset: Int, windowWidth: Int, screenWidth: Int): Int =
      if (anchoredLeft) offset + windowWidth / 2 else screenWidth - offset - windowWidth / 2
  }

  private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private var downRawX = 0f
  private var downRawY = 0f
  private var startX = 0
  private var startY = 0

  /** True from the moment a touch moves past the slop until it is let go. */
  var dragging = false
    private set

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), context.resources.displayMetrics).toInt()

  private fun clampY(y: Int): Int {
    val maxY = (context.resources.displayMetrics.heightPixels - dp(BOTTOM_RESERVE_DP)).coerceAtLeast(0)
    return y.coerceIn(0, maxY)
  }

  /** Places the window where it was last left, before it is attached. */
  fun restore() {
    params.y = clampY(prefs.getInt(PREF_Y, dp(DEFAULT_Y_DP)))
    place(prefs.getBoolean(PREF_LEFT, false))
  }

  /** Listens on the whole overlay (none of its parts handle touches themselves). */
  fun attach() {
    view.root.setOnTouchListener { _, event -> onTouch(event) }
  }

  private fun place(left: Boolean) {
    view.setDock(left)
    params.gravity = Gravity.TOP or if (left) Gravity.LEFT else Gravity.RIGHT
    params.x = dp(EDGE_MARGIN_DP)
  }

  private fun endDrag() {
    val width = context.resources.displayMetrics.widthPixels
    val left = dockLeftFor(windowCenterX(view.dockedLeft, params.x, view.root.width, width), width)
    dragging = false
    place(left)
    relayout()
    prefs.edit().putBoolean(PREF_LEFT, left).putInt(PREF_Y, params.y).apply()
    onDragChanged(false)
  }

  private fun onTouch(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downRawX = event.rawX
        downRawY = event.rawY
        startX = params.x
        startY = params.y
        dragging = false
      }
      MotionEvent.ACTION_MOVE -> {
        val dx = (event.rawX - downRawX).toInt()
        val dy = (event.rawY - downRawY).toInt()
        if (!dragging && (abs(dx) > dp(DRAG_SLOP_DP) || abs(dy) > dp(DRAG_SLOP_DP))) {
          dragging = true
          // The bubble would block the avatar from reaching the far side; it comes back after the drop.
          onDragChanged(true)
        }
        if (dragging) {
          // x counts from the edge the window is anchored to: moving away from it grows x.
          params.x = (if (view.dockedLeft) startX + dx else startX - dx).coerceAtLeast(0)
          params.y = clampY(startY + dy)
          relayout()
        }
      }
      MotionEvent.ACTION_UP -> if (dragging) endDrag() else openApp()
      MotionEvent.ACTION_CANCEL -> if (dragging) endDrag()
      else -> return false
    }
    return true
  }
}
