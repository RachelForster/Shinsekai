package studio.shinsekai

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The floating companion's look: a round avatar with a chat bubble beside it. The bubble grows away from
 * the screen edge the avatar is docked to, like a call bubble with the latest line next to it.
 */
class FloatingBubbleView(private val context: Context) {
  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), context.resources.displayMetrics).toInt()

  private val avatarSize = dp(60)
  private val accent = Color.argb(230, 167, 139, 250)

  val root: LinearLayout = LinearLayout(context).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    setPadding(dp(4), dp(4), dp(4), dp(4))
  }

  private val avatar = ImageView(context).apply {
    layoutParams = FrameLayout.LayoutParams(avatarSize, avatarSize, Gravity.CENTER)
    scaleType = ImageView.ScaleType.CENTER_CROP
    background = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(Color.argb(235, 22, 26, 60))
    }
    clipToOutline = true
    setImageResource(R.mipmap.ic_launcher)
  }

  /** A ring drawn over the picture, so the edge stays crisp whatever the avatar shows. */
  private val ring = View(context).apply {
    layoutParams = FrameLayout.LayoutParams(avatarSize, avatarSize, Gravity.CENTER)
    background = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(Color.TRANSPARENT)
      setStroke(dp(2), accent)
    }
  }

  val closeButton: TextView = TextView(context).apply {
    gravity = Gravity.CENTER
    text = "×"
    setTextColor(Color.WHITE)
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
    background = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(Color.argb(210, 12, 16, 42))
      setStroke(dp(1), Color.argb(140, 255, 255, 255))
    }
  }

  /** The draggable, tappable part. */
  val avatarFrame: FrameLayout = FrameLayout(context).apply {
    val size = avatarSize + dp(8)
    layoutParams = LinearLayout.LayoutParams(size, size)
    addView(avatar)
    addView(ring)
    addView(closeButton)
  }

  private val nameView = TextView(context).apply {
    setTextColor(accent)
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
    setTypeface(typeface, Typeface.BOLD)
    maxLines = 1
    ellipsize = TextUtils.TruncateAt.END
  }

  private val textView = TextView(context).apply {
    setTextColor(Color.parseColor("#F4F7FF"))
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
    maxLines = 4
    ellipsize = TextUtils.TruncateAt.END
    setLineSpacing(0f, 1.15f)
  }

  val bubble: LinearLayout = LinearLayout(context).apply {
    orientation = LinearLayout.VERTICAL
    setPadding(dp(12), dp(8), dp(12), dp(9))
    addView(nameView)
    addView(textView)
    visibility = View.GONE
  }

  private val bubbleBackground = GradientDrawable(
    GradientDrawable.Orientation.TL_BR,
    intArrayOf(Color.argb(240, 26, 31, 76), Color.argb(246, 13, 17, 48)),
  ).apply {
    setStroke(dp(1), Color.argb(130, 162, 180, 255))
  }

  /** True while the avatar is docked to the left edge, so the bubble opens to its right. */
  var dockedLeft: Boolean = false
    private set

  init {
    bubble.background = bubbleBackground
    textView.maxWidth = dp(220)
    nameView.maxWidth = dp(220)
    setDockedLeft(false)
  }

  /** Puts the bubble on the side away from the edge and points its tail corner at the avatar. */
  fun setDockedLeft(left: Boolean) {
    dockedLeft = left
    root.removeAllViews()
    val gap = dp(6)
    val bubbleParams = LinearLayout.LayoutParams(
      LinearLayout.LayoutParams.WRAP_CONTENT,
      LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply {
      gravity = Gravity.CENTER_VERTICAL
      if (left) leftMargin = gap else rightMargin = gap
    }
    if (left) {
      root.addView(avatarFrame)
      root.addView(bubble, bubbleParams)
    } else {
      root.addView(bubble, bubbleParams)
      root.addView(avatarFrame)
    }
    val round = dp(16).toFloat()
    val tail = dp(4).toFloat()
    // Radii order: top-left, top-right, bottom-right, bottom-left (x and y for each).
    bubbleBackground.cornerRadii = if (left) {
      floatArrayOf(tail, tail, round, round, round, round, round, round)
    } else {
      floatArrayOf(round, round, tail, tail, round, round, round, round)
    }
    val closeSize = dp(18)
    closeButton.layoutParams = FrameLayout.LayoutParams(
      closeSize,
      closeSize,
      Gravity.TOP or if (left) Gravity.END else Gravity.START,
    )
  }

  fun setContent(characterName: String, speech: String) {
    nameView.text = characterName
    textView.text = speech
  }

  fun showBubble(visible: Boolean) {
    bubble.visibility = if (visible && textView.text.isNotBlank()) View.VISIBLE else View.GONE
  }

  fun setAvatar(bitmap: Bitmap) {
    avatar.setImageBitmap(bitmap)
  }
}
