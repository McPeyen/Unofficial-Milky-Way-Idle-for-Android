package com.mcpeyen.unofficialmilkywayidle

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts

private val OUTSIDE_SCHEMES = setOf("https", "http", "mailto", "discord", "steam")

/** Opens a link in the app it belongs to, or in a browser tab in our colours. False when nothing can open it. */
fun Context.openLink(uri: Uri): Boolean {
    if (uri.scheme !in OUTSIDE_SCHEMES) return true // not something a page should be able to start
    // These extras turn a plain browser into a Custom Tab. The session has to be present, but may be null.
    val tab = Bundle().apply {
        putBinder("android.support.customtabs.extra.SESSION", null)
        putInt("android.support.customtabs.extra.TOOLBAR_COLOR", AppSettings(this@openLink).theme.bar)
        putInt("android.support.customtabs.extra.TITLE_VISIBILITY", 1)
        putInt("androidx.browser.customtabs.extra.COLOR_SCHEME", 2)
    }
    return try {
        startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).putExtras(tab))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/** For onCreateWindow: a new window only tells its address once it loads, so a throwaway WebView catches that */
fun catchNewWindow(opener: WebView, transport: Message, onLink: (Uri) -> Unit) {
    val catcher = WebView(opener.context)
    catcher.webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(popup: WebView, request: WebResourceRequest): Boolean {
            onLink(request.url)
            popup.post { popup.destroy() }
            return true
        }
    }
    (transport.obj as WebView.WebViewTransport).webView = catcher
    transport.sendToTarget()
}

/** Lets a page's file fields use the phone's file picker. Create it with the activity. */
class PageFilePicker(activity: ComponentActivity) {
    private var pending: ValueCallback<Array<Uri>>? = null
    private val launcher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val files = if (result.resultCode == Activity.RESULT_OK) {
            WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        } else null
        answer(files)
    }

    fun choose(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        answer(null)
        pending = callback
        return try {
            launcher.launch(params.createIntent())
            true
        } catch (_: ActivityNotFoundException) {
            pending = null
            false
        }
    }

    /** The page waits for an answer, even when that is "nothing" */
    fun answer(files: Array<Uri>?) {
        pending?.onReceiveValue(files)
        pending = null
    }
}
