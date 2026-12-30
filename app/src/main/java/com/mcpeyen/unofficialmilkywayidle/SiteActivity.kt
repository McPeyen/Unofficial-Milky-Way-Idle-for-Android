package com.mcpeyen.unofficialmilkywayidle

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.isInvisible
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.withStarted
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.progressindicator.LinearProgressIndicator
import com.google.android.material.snackbar.Snackbar
import kotlinx.coroutines.launch
import java.io.IOException

/**
 * A browser for the few sites that belong with the game: the ones the user's scripts also run on, such as the combat
 * simulator, and Greasy Fork, where tapping Install adds the script to this app.
 */
class SiteActivity : AppCompatActivity() {
    private val viewModel: ScriptManagerViewModel by viewModels()
    private val files = PageFilePicker(this)
    private val saver = PageFileSaver(this) { show(getString(it)) }

    private lateinit var toolbar: MaterialToolbar
    private lateinit var progress: LinearProgressIndicator
    private lateinit var container: FrameLayout
    private lateinit var engine: ScriptEngine
    private var webView: WebView? = null
    private var lateScripts: List<String> = emptyList()

    private val goBackInPage = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            webView?.goBack()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableDarkEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_site)
        toolbar = findViewById(R.id.toolbar)
        progress = findViewById(R.id.site_progress)
        container = findViewById(R.id.site_container)

        toolbar.setNavigationOnClickListener { finish() }
        toolbar.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                R.id.menu_reload_page -> webView?.reload()
                R.id.menu_open_browser -> webView?.url?.let { openOutside(Uri.parse(it)) }
            }
            true
        }
        onBackPressedDispatcher.addCallback(this, goBackInPage)

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    viewModel.message.collect { message ->
                        if (message == null) return@collect
                        show(message.text)
                        viewModel.messageShown(message)
                    }
                }
                launch {
                    viewModel.addState.collect { state ->
                        if (state is ScriptManagerViewModel.AddState.Failed) show(getString(state.text))
                        if (state !is ScriptManagerViewModel.AddState.Working) progress.isInvisible = true
                    }
                }
            }
        }
        open(savedInstanceState?.getString(KEY_URL) ?: intent.getStringExtra(EXTRA_URL) ?: return finish())
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_URL, webView?.url)
    }

    override fun onDestroy() {
        files.answer(null)
        closeWebView()
        super.onDestroy()
    }

    private fun open(url: String) {
        val view = createWebView()
        findViewById<TextView>(R.id.site_host).text = Uri.parse(url).host
        lifecycleScope.launch {
            val greasyFork = PageScript(GREASY_FORK_SCRIPT, setOf(GREASY_FORK))
            val saving = PageScript(PageMods.saving(this@SiteActivity), emptySet())
            val own = try {
                engine.documentStartScripts()
            } catch (e: IOException) { // the page itself still works
                Log.e("SiteActivity", "Could not prepare the scripts", e)
                emptyList()
            }
            val scripts = listOf(saving) + own + greasyFork
            val everywhere = scripts.flatMapTo(mutableSetOf()) { it.origins }
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(view, "MwiNative", everywhere) { _, message, _, mainFrame, reply ->
                    if (mainFrame && message.type == WebMessageCompat.TYPE_STRING) onPageMessage(message.data.orEmpty(), reply::postMessage)
                }
            }
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                // A script that runs everywhere still only gets the sites the others are for
                for (script in scripts) {
                    WebViewCompat.addDocumentStartJavaScript(view, script.source, script.origins.ifEmpty { everywhere })
                }
            } else {
                lateScripts = scripts.map { it.source }
            }
            lifecycle.withStarted { view.loadUrl(url) } // nobody waits for a page that nobody sees
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val view = WebView(this)
        webView = view
        (application as McMilkyWayIdle).pages.add(view)
        view.setBackgroundColor(getColor(R.color.background_color))
        container.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // Most of these pages are made for a desktop screen
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(true)
        }
        view.webViewClient = PageClient()
        view.webChromeClient = PageChrome()
        view.setDownloadListener { url, _, _, _, _ -> openOutside(Uri.parse(url)) }
        engine = ScriptEngine.create(this).also {
            it.attach(view)
            it.onOpenTab = { url -> follow(Uri.parse(url)) }
        }
        return view
    }

    /** These pages can only save files, which the user has to agree to in the file picker */
    private fun onPageMessage(raw: String, reply: (String) -> Unit) {
        val message = parsePageMessage(raw) ?: return
        if (message.optString("type") == "save") saver.save(message) { reply(PageFileSaver.answer(message, it)) }
    }

    private fun closeWebView() {
        val view = webView ?: return
        webView = null
        engine.detach()
        container.removeView(view)
        (application as McMilkyWayIdle).pages.remove(view)
        view.destroy()
    }

    /** True when the link is taken care of and the page should stay where it is */
    private fun intercept(uri: Uri): Boolean = when {
        uri.scheme != "https" -> { openOutside(uri); true }
        uri.path.orEmpty().endsWith(".user.js") -> { offerScript(uri); true }
        GameSite.isGame(uri) -> { finish(); true } // the game is already open behind this page
        else -> false
    }

    /** Links that would open a new tab in a browser stay in this one */
    private fun follow(uri: Uri) {
        if (!intercept(uri)) webView?.loadUrl(uri.toString())
    }

    private fun offerScript(uri: Uri) {
        val name = Uri.decode(uri.lastPathSegment.orEmpty()).removeSuffix(".user.js")
        MaterialAlertDialogBuilder(this)
            .setTitle(getString(R.string.install_title, name))
            .setMessage(R.string.install_warning)
            .setPositiveButton(R.string.add_script) { _, _ ->
                progress.isIndeterminate = true
                progress.isInvisible = false
                viewModel.resetAdd()
                viewModel.add(uri.toString(), "")
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    private fun openOutside(uri: Uri) {
        if (!openLink(uri)) show(getString(R.string.error_no_browser))
    }

    private fun show(text: String) = Snackbar.make(container, text, Snackbar.LENGTH_LONG).show()

    private inner class PageClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            request.isForMainFrame && intercept(request.url)

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            findViewById<TextView>(R.id.site_host).text = Uri.parse(url).host
            lateScripts.forEach { view.evaluateJavascript(it, null) }
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            goBackInPage.isEnabled = view.canGoBack()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            view.setBackgroundColor(Color.WHITE) // WebView's own error page has dark text
            show(getString(R.string.error_offline))
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view === webView) finish()
            return true
        }
    }

    private inner class PageChrome : WebChromeClient() {
        override fun onProgressChanged(view: WebView, percent: Int) {
            if (viewModel.addState.value == ScriptManagerViewModel.AddState.Working) return
            progress.isIndeterminate = false
            progress.setProgressCompat(percent, true)
            progress.isInvisible = percent == 100
        }

        override fun onReceivedTitle(view: WebView, title: String?) {
            findViewById<TextView>(R.id.site_title).text = title
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (isUserGesture) catchNewWindow(view, resultMsg, ::follow)
            return isUserGesture
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams) =
            files.choose(callback, params)
    }

    companion object {
        const val FIND_SCRIPTS_URL = "https://greasyfork.org/en/scripts/by-site/milkywayidle.com"
        private const val EXTRA_URL = "url"
        private const val KEY_URL = "url"
        private const val GREASY_FORK = "https://greasyfork.org"

        /** The site's own switch for "I already have a user script manager", which it cannot detect here */
        private const val GREASY_FORK_SCRIPT =
            "if(location.hostname==='greasyfork.org')try{localStorage.setItem('manualOverrideInstallJS','1')}catch(e){}"

        fun intent(context: Context, url: String): Intent =
            Intent(context, SiteActivity::class.java).putExtra(EXTRA_URL, url)
    }
}
