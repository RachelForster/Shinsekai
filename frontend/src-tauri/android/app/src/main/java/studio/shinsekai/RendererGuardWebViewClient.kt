package studio.shinsekai

import android.graphics.Bitmap
import android.net.http.SslError
import android.os.Build
import android.os.Message
import android.util.Log
import android.view.KeyEvent
import android.webkit.ClientCertRequest
import android.webkit.HttpAuthHandler
import android.webkit.RenderProcessGoneDetail
import android.webkit.SafeBrowsingResponse
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.annotation.RequiresApi

/**
 * Wraps the page's own WebView client and passes every call on to it unchanged, except one: when the page's
 * renderer process exits. Unhandled, Android then kills the whole app, which in floating mode (the app in the
 * background, its renderer the first thing the system reclaims) looked like the floating window closing itself
 * and taking the app with it. Handled here, the app process and its foreground services stay up.
 */
object RendererGuard {
  private const val TAG = "ShinsekaiRenderer"

  /**
   * Keeps the renderer at the app's own importance while the page is hidden (by default its priority is
   * dropped then), and catches its loss. Older Android has neither API; nothing changes there.
   */
  fun install(webView: WebView, onRendererGone: (crashed: Boolean) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    try {
      webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
      val current = webView.webViewClient
      if (current !is RendererGuardWebViewClient) {
        webView.webViewClient = RendererGuardWebViewClient(current, onRendererGone)
      }
    } catch (t: Throwable) {
      Log.w(TAG, "Unable to guard the WebView renderer", t)
    }
  }
}

@RequiresApi(Build.VERSION_CODES.O)
class RendererGuardWebViewClient(
  private val inner: WebViewClient,
  private val onRendererGone: (crashed: Boolean) -> Unit,
) : WebViewClient() {
  override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
    val crashed = detail?.didCrash() ?: false
    Log.w("ShinsekaiRenderer", "WebView renderer gone (crashed=$crashed, priority=${detail?.rendererPriorityAtExit()})")
    onRendererGone(crashed)
    return true
  }

  override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? =
    inner.shouldInterceptRequest(view, request)

  @Deprecated("Deprecated in Java")
  @Suppress("DEPRECATION")
  override fun shouldInterceptRequest(view: WebView?, url: String?): WebResourceResponse? =
    inner.shouldInterceptRequest(view, url)

  override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean =
    inner.shouldOverrideUrlLoading(view, request)

  @Deprecated("Deprecated in Java")
  @Suppress("DEPRECATION")
  override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean =
    inner.shouldOverrideUrlLoading(view, url)

  override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
    inner.onPageStarted(view, url, favicon)
  }

  override fun onPageFinished(view: WebView?, url: String?) {
    inner.onPageFinished(view, url)
  }

  override fun onLoadResource(view: WebView?, url: String?) {
    inner.onLoadResource(view, url)
  }

  override fun onPageCommitVisible(view: WebView?, url: String?) {
    inner.onPageCommitVisible(view, url)
  }

  override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
    inner.onReceivedError(view, request, error)
  }

  @Deprecated("Deprecated in Java")
  @Suppress("DEPRECATION")
  override fun onReceivedError(view: WebView?, errorCode: Int, description: String?, failingUrl: String?) {
    inner.onReceivedError(view, errorCode, description, failingUrl)
  }

  override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
    inner.onReceivedHttpError(view, request, errorResponse)
  }

  override fun onFormResubmission(view: WebView?, dontResend: Message?, resend: Message?) {
    inner.onFormResubmission(view, dontResend, resend)
  }

  override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
    inner.doUpdateVisitedHistory(view, url, isReload)
  }

  override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler?, error: SslError?) {
    inner.onReceivedSslError(view, handler, error)
  }

  override fun onReceivedClientCertRequest(view: WebView?, request: ClientCertRequest?) {
    inner.onReceivedClientCertRequest(view, request)
  }

  override fun onReceivedHttpAuthRequest(view: WebView?, handler: HttpAuthHandler?, host: String?, realm: String?) {
    inner.onReceivedHttpAuthRequest(view, handler, host, realm)
  }

  override fun shouldOverrideKeyEvent(view: WebView?, event: KeyEvent?): Boolean =
    inner.shouldOverrideKeyEvent(view, event)

  override fun onUnhandledKeyEvent(view: WebView?, event: KeyEvent?) {
    inner.onUnhandledKeyEvent(view, event)
  }

  override fun onScaleChanged(view: WebView?, oldScale: Float, newScale: Float) {
    inner.onScaleChanged(view, oldScale, newScale)
  }

  override fun onReceivedLoginRequest(view: WebView?, realm: String?, account: String?, args: String?) {
    inner.onReceivedLoginRequest(view, realm, account, args)
  }

  @RequiresApi(Build.VERSION_CODES.O_MR1)
  override fun onSafeBrowsingHit(
    view: WebView?,
    request: WebResourceRequest?,
    threatType: Int,
    callback: SafeBrowsingResponse?,
  ) {
    inner.onSafeBrowsingHit(view, request, threatType, callback)
  }
}
