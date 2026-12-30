package com.mcpeyen.unofficialmilkywayidle

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.SharedPreferences
import android.content.res.Configuration
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.util.Log
import android.util.Rational
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.getSystemService
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withStarted
import androidx.webkit.ScriptHandler
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.snackbar.Snackbar
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException

/** Hosts the game page: loads it, keeps it alive, and gives its scripts what a phone can do. */
class MainActivity : AppCompatActivity() {
    private lateinit var settings: AppSettings
    private lateinit var scripts: ScriptRepository
    internal lateinit var sounds: GameSounds
        private set
    private val home get() = (application as McMilkyWayIdle).home
    private var gameShowing = false
    private var watchable = false
    /** The colour of the page's own header line and bar, when it shows them */
    private var pageBar: Int? = null
    /** The page has its layout for a phone on its side. An old page view, or one that misses a part, keeps the game's own. */
    private var pageTheatre = false
    private var hidesStatusBar = false
    private var opening = false
    private var updateNotice: Snackbar? = null
    private var updated = false
    private var countedStart = false
    private var soundOfferUntil = 0L
    private var viewAsked = false
    private lateinit var overlay: ShellOverlay
    private lateinit var root: FrameLayout
    private lateinit var container: FrameLayout

    private var webView: WebView? = null
    private var engine: ScriptEngine? = null
    private val handlers = mutableListOf<ScriptHandler>()
    /** Only for WebViews too old to register scripts ahead of the page */
    private var lateSources = emptyList<String>()

    private var loadJob: Job? = null
    private var slowJob: Job? = null
    private var updateJob: Job? = null
    private var retryJob: Job? = null
    private var retries = 0
    private var loadedRevision = -1
    private val journey = Journey()
    internal var withoutScripts = false
        private set
    private var pageFailed = false
    private var isSlow = false
    private var waitingForNetwork = false
    private var lastCrash = 0L
    private val files = PageFilePicker(this)
    private val saver = PageFileSaver(this, ::toast)

    private val openScripts = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data ?: return@registerForActivityResult
        if (data.getBooleanExtra(ScriptManagerActivity.EXTRA_RELOAD, false)) {
            withoutScripts = false // the list is where a broken one is switched off
            load(reload = true)
        }
        if (data.getBooleanExtra(ScriptManagerActivity.EXTRA_SETTINGS, false)) js("window.__mwiApp&&window.__mwiApp.openSettings()")
    }

    // A field, because the preferences only hold on to it weakly
    private val onSetting = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        when (key) {
            AppSettings.KEY_LAST_GAME, AppSettings.KEY_GAME_STARTS, AppSettings.KEY_SOUND_OFFERED, AppSettings.KEY_VIEW_OFFERED -> Unit
            else -> {
                if (key == AppSettings.KEY_FLOATING) updateFloating()
                if (key == AppSettings.KEY_SOUND) sounds.sync() else sounds.refresh()
                applyBars()
                configurePage()
            }
        }
    }
    private val onNetwork = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = runOnUiThread {
            if (waitingForNetwork && lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) load(reload = true)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        val clear = SystemBarStyle.dark(Color.TRANSPARENT)
        enableEdgeToEdge(clear, clear)
        setContentView(R.layout.activity_main)

        settings = AppSettings(this)
        volumeControlStream = AudioManager.STREAM_MUSIC
        sounds = GameSounds(this, settings)
        countedStart = savedInstanceState?.getBoolean(COUNTED_START) == true
        scripts = ScriptRepository.get(this)
        root = findViewById(R.id.root)
        container = findViewById(R.id.web_container)
        overlay = ShellOverlay(root)
        overlay.floating = isInPictureInPictureMode
        addOnPictureInPictureModeChangedListener { setFloating(it.isInPictureInPictureMode) }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        fitSystemBars()
        applyBars()
        settings.prefs.registerOnSharedPreferenceChangeListener(onSetting)
        onBackPressedDispatcher.addCallback(this, onBack)
        home.queue { CharacterShortcuts.publish(applicationContext) }

        withoutScripts = savedInstanceState?.getBoolean(WITHOUT_SCRIPTS) ?: (intent.action == ACTION_WITHOUT_SCRIPTS)
        // Android keeps the intent, and by the time it is brought up again the player may be on another character
        val isNew = savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        if (isNew) characterIn(intent)?.let { settings.lastGame = it }
        createWebView()
        load(reload = false)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.action == ACTION_WITHOUT_SCRIPTS) {
            withoutScripts = true
            load(reload = true)
        }
        characterIn(intent)?.let(::openCharacter)
    }

    /** From the widget or the launcher icon. Any app can start this screen, so nothing but a character's address counts. */
    private fun characterIn(intent: Intent): String? =
        if (intent.action == Intent.ACTION_VIEW) GameSite.addressOf(intent.dataString) else null

    private fun openCharacter(address: String) {
        val view = webView
        if (view != null && !pageFailed && GameSite.addressOf(journey.to ?: view.url) == address) { // it is here already, or on its way
            if (isSlow) load(reload = true) // for long, and nothing came up
            else if (journey.to == null && !overlay.isShowing) view.evaluateJavascript("!!(window.__mwiApp&&window.__mwiApp.isLost())") { isLost ->
                if (isLost == "true" && view === webView && journey.to == null) load(reload = true)
            }
            return
        }
        settings.lastGame = address
        if (view == null) createWebView()
        load(reload = false)
    }

    override fun onStart() {
        super.onStart()
        if (webView == null) { // its process was killed while nobody was looking
            createWebView()
            load(reload = false)
        } else if (loadedRevision >= 0 && scripts.revision.value != loadedRevision) {
            lifecycleScope.launch { registerScripts() } // ready for the next reload, whoever starts it
        }
        if (!overlay.isShowing) updateScripts()
        else if (!pageFailed) watchForSlowness() // it was left while it loaded
        getSystemService<ConnectivityManager>()?.registerDefaultNetworkCallback(onNetwork) // it tells right away if there is one
    }

    /** The page itself is stopped by McMilkyWayIdle */
    override fun onStop() {
        getSystemService<ConnectivityManager>()?.unregisterNetworkCallback(onNetwork)
        slowJob?.cancel()
        updateJob?.cancel() // onStart looks again
        super.onStop()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !overlay.floating) { offerView(); offerSound(); showUpdate() }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean(COUNTED_START, countedStart)
        outState.putBoolean(WITHOUT_SCRIPTS, withoutScripts)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, volumeObserver)
        configurePage() // the volume and the launcher can have changed meanwhile
        opening = false
        updateFloating()
        showUpdate()
    }

    override fun onPause() {
        contentResolver.unregisterContentObserver(volumeObserver)
        super.onPause()
    }

    private var soundBlocked = ""
    private val volumeObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = reportVolume()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val handled = super.dispatchKeyEvent(event)
        // Android can take a while to save the new volume. Let it handle the key first.
        when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE ->
                root.postDelayed(::reportVolume, 100)
        }
        return handled
    }

    private fun reportVolume() {
        val blocked = sounds.blocked
        if (blocked != soundBlocked) configurePage(blocked)
    }

    private fun configurePage(blocked: String = sounds.blocked) {
        soundBlocked = blocked
        val config = pageConfig().put("soundBlocked", blocked)
        js("window.__mwiApp&&window.__mwiApp.configure($config)")
    }

    override fun onDestroy() {
        settings.prefs.unregisterOnSharedPreferenceChangeListener(onSetting)
        files.answer(null)
        destroyWebView()
        super.onDestroy()
    }

    // ── loading ──

    private fun load(reload: Boolean) {
        val view = webView ?: return
        val address = settings.lastGame ?: GameSite.HOME
        val isReload = reload && journey.to == null && GameSite.isGame(view.url?.let(Uri::parse))
        if (!isReload) journey.leaveFor(address)
        resetPage()
        updated = false
        updateNotice?.dismiss()
        pageFailed = false
        isSlow = false
        waitingForNetwork = false
        retryJob?.cancel()
        overlay.loading(R.string.shell_loading_scripts)
        loadJob?.cancel()
        loadJob = lifecycleScope.launch {
            registerScripts()
            lifecycle.withStarted { // nobody waits for a page that nobody sees
                overlay.loading(R.string.shell_connecting)
                watchForSlowness()
                journey.setOff()
                if (isReload) view.reload() else view.loadUrl(address)
            }
        }
    }

    private suspend fun registerScripts() {
        val revision = scripts.revision.value
        val mods = withContext(Dispatchers.IO) { PageMods.source(this@MainActivity, pageConfig().put("characters", CharacterStore(this@MainActivity).read().toJson())) }
        val own = try {
            if (withoutScripts) emptyList() else engine?.documentStartScripts().orEmpty().map { it.source }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) { // the game matters more than its scripts
            Log.e(TAG, "Could not prepare the scripts", e)
            toast(R.string.scripts_failed)
            emptyList()
        }
        val view = webView ?: return
        handlers.forEach { it.remove() }
        handlers.clear()
        val sources = listOf(mods) + own
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            sources.mapTo(handlers) { WebViewCompat.addDocumentStartJavaScript(view, it, GameSite.ORIGINS) }
        } else {
            lateSources = sources
        }
        loadedRevision = revision
    }

    /**
     * A start without scripts is for when something is broken, and that may be our own layout, whose switch is inside the page.
     * So it is also one in Classic View. The page is told what is stored as well, so that the choice can be changed there.
     */
    private fun pageConfig(): JSONObject = settings.toPageConfig().apply {
        if (withoutScripts) put("savedView", settings.mobileView).put("mobileView", false)
    }

    /** Once the game is up, so that looking for updates never delays it. Does nothing if that happened recently. */
    private fun updateScripts() {
        if (withoutScripts || updateJob?.isActive == true || !isOnline()) return
        updateJob = lifecycleScope.launch {
            val results = try {
                scripts.updateAll(force = false).values
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) { // such as no space left. It is tried again the next time.
                Log.e(TAG, "Could not update the scripts", e)
                return@launch
            }
            if (results.none { it is ScriptResult.Ok && it.changed && it.script.isEnabled }) return@launch
            registerScripts()
            updated = true
            showUpdate()
        }
    }

    private fun showUpdate() {
        if (!updated || overlay.floating || !hasWindowFocus()) return
        updated = false
        updateNotice = Snackbar.make(root, R.string.scripts_updated, SNACKBAR_TIME)
            .setAction(R.string.reload) { load(reload = true) }.also { it.show() }
    }

    private fun watchForSlowness() {
        slowJob?.cancel()
        slowJob = lifecycleScope.launch {
            delay(SLOW_AFTER)
            if (!overlay.isShowing || pageFailed) return@launch
            isSlow = true
            overlay.problem(
                getString(R.string.shell_slow),
                R.string.shell_show_page to { overlay.hide() },
                R.string.shell_without_scripts to ::startWithoutScripts,
                busy = true,
            )
        }
    }

    internal fun startWithoutScripts() {
        withoutScripts = true
        if (webView == null) createWebView()
        load(reload = true)
    }

    /** A server restart or a weak signal usually passes, so the player should not have to keep tapping */
    private fun retryLater() {
        retryJob?.cancel()
        retryJob = lifecycleScope.launch {
            delay((RETRY_AFTER shl retries).coerceAtMost(RETRY_AT_MOST))
            lifecycle.withStarted { }
            retries = (retries + 1).coerceAtMost(4)
            load(reload = true)
        }
    }

    private fun fail(text: String, offline: Boolean = false) {
        resetPage()
        pageFailed = true
        waitingForNetwork = offline
        slowJob?.cancel()
        overlay.problem(text, R.string.shell_retry to { load(reload = true) }, R.string.shell_scripts to ::showScripts)
    }

    private fun isOnline(): Boolean = getSystemService<ConnectivityManager>()?.activeNetwork != null

    // ── the page ──

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() {
        val view = WebView(this)
        webView = view
        (application as McMilkyWayIdle).pages.add(view)
        view.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> updateFloating() }
        view.setBackgroundColor(Color.TRANSPARENT)
        container.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(true) // so window.open reaches onCreateWindow
            textZoom = 100 // the game lays itself out in fixed proportions
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        view.isHapticFeedbackEnabled = true
        view.webViewClient = PageClient()
        view.webChromeClient = PageChrome()
        view.setDownloadListener { url, _, _, _, _ -> openOutside(Uri.parse(url)) }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(view, "MwiNative", GameSite.ORIGINS) { _, message, origin, mainFrame, reply ->
                if (mainFrame && message.type == WebMessageCompat.TYPE_STRING) message.data?.let { onPageMessage(it, origin.toString(), reply::postMessage) }
            }
        }
        engine = ScriptEngine.create(this).also {
            it.attach(view)
            it.onOpenTab = { url -> openSite(Uri.parse(url)) }
        }
    }

    private fun destroyWebView() {
        resetPage()
        loadJob?.cancel()
        slowJob?.cancel()
        engine?.detach()
        engine = null
        handlers.clear()
        onBack.forget()
        webView?.let {
            container.removeView(it)
            (application as McMilkyWayIdle).pages.remove(it)
            it.destroy()
        }
        webView = null
    }

    private fun js(code: String) { webView?.evaluateJavascript(code, null) }

    private fun resetPage() {
        gameShowing = false
        watchable = false
        pageBar = null
        pageTheatre = false
        soundOfferUntil = 0L
        viewAsked = false
        sounds.forget()
        updateFloating()
        applyBars()
    }

    internal fun onPageMessage(raw: String, origin: String, reply: (String) -> Unit) {
        val message = parsePageMessage(raw) ?: return
        when (message.optString("type")) {
            "start" -> {
                resetPage()
                configurePage()
                if (overlay.floating) floatPage()
                (application as McMilkyWayIdle).absence.again()
            }
            "stage" -> {
                slowJob?.cancel()
                isSlow = false
                if (!pageFailed) { retries = 0; overlay.hide() }
                gameShowing = !pageFailed && message.optString("stage") == "game"
                if (!gameShowing) watchable = false
                updateFloating()
                applyBars()
                if (gameShowing) {
                    offerView()
                    offerSound()
                    updateScripts()
                }
            }
            "bar" -> {
                pageBar = message.optString("color").takeIf { COLOR.matches(it) }?.let(Color::parseColor)
                pageTheatre = message.optBoolean("theatre")
                applyBars()
            }
            "watch" -> {
                watchable = message.optBoolean("ok")
                updateFloating()
            }
            "scripts" -> showScripts()
            "set" -> SettingChange.parse(message)?.applyTo(settings) // the page hears of it through onSetting
            "soundTest" -> if (!overlay.floating) sounds.preview()
            "reload" -> { withoutScripts = false; load(reload = true) }
            "haptic" -> haptic(message.optString("kind"))
            "sound" -> if (!overlay.floating) sounds.play(message.optString("id"), message.optDouble("gain", 1.0),
                message.optDouble("pan", 0.0), message.optDouble("rate", 1.0))
            "stream" -> sounds.stream(if (overlay.floating) "" else message.optString("id")) // its end counts everywhere
            "viewAnswer" -> (message.opt("mobile") as? Boolean)?.let { if (viewAsked && !settings.viewOffered) settings.mobileView = it }
            "soundOffered" -> if (gameShowing && !overlay.floating && !settings.soundOffered && settings.gameStarts >= OFFER_AFTER) {
                settings.soundOffered = true
                soundOfferUntil = SystemClock.elapsedRealtime() + 20_000L
            }
            "soundAnswer" -> {
                if (message.optBoolean("yes") && gameShowing && hasWindowFocus() && SystemClock.elapsedRealtime() < soundOfferUntil) {
                    settings.sound = true
                }
                soundOfferUntil = 0L
            }
            "characters" -> CharacterMessage.list(message)?.let { all -> home.change(isAll = true) { it.replace(origin, all) } }
            "character" -> CharacterMessage.character(message)?.let { one ->
                home.change { it.update(origin, one, CharacterMessage.look(message), CharacterMessage.picture(message)) }
            }
            "addWidget" -> if (hasWindowFocus() && !overlay.floating) {
                getSystemService<AppWidgetManager>()?.requestPinAppWidget(CharacterWidget.component(this), null, null)
            }
            "save" -> saver.save(message) { reply(PageFileSaver.answer(message, it)) }
        }
    }

    /** Classic View or Mobile View, asked until it is answered. The page waits for a quiet moment and a screen on which they differ. */
    private fun offerView() {
        if (!gameShowing || opening || overlay.floating || !hasWindowFocus() || settings.viewOffered || withoutScripts) return
        viewAsked = true
        js("window.__mwiApp&&window.__mwiApp.offerView()")
    }

    private fun offerSound() {
        if (!gameShowing || opening || overlay.floating || !hasWindowFocus() || settings.soundOffered || settings.sound) return
        if (!countedStart) {
            countedStart = true
            if (settings.gameStarts < OFFER_AFTER) settings.gameStarts++
        }
        if (settings.gameStarts >= OFFER_AFTER) js("window.__mwiApp&&window.__mwiApp.offerSound()")
    }

    private inner class PageClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || GameSite.isGame(request.url)) return false
            openSite(request.url)
            return true
        }

        /** Also called when the game moves between its own pages without loading */
        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            if (!journey.hasArrived(url)) return
            val uri = url?.let(Uri::parse) ?: return
            if (!GameSite.isGame(uri)) return
            settings.lastGame = when (uri.path) {
                "/game" -> GameSite.addressOf(url) ?: return
                "/", "/characterSelect" -> null
                else -> return
            }
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            journey.started(url)
            resetPage()
            if (GameSite.isGame(url?.let(Uri::parse))) lateSources.forEach { view.evaluateJavascript(it, null) }
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (journey.to != null) doUpdateVisitedHistory(view, view.url, false) // it was told of its address before it began
            if (overlay.isShowing && !pageFailed && slowJob?.isActive == true) overlay.loading(R.string.shell_starting)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            Log.w(TAG, "Page failed to load: ${error.errorCode} ${error.description}")
            if (isOnline()) { fail(getString(R.string.shell_unreachable)); retryLater() } else fail(getString(R.string.shell_offline), offline = true)
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (!request.isForMainFrame || response.statusCode < 500) return
            fail(getString(R.string.shell_server_error, response.statusCode))
            retryLater()
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (error.url == view.url || overlay.isShowing) fail(getString(R.string.shell_insecure))
        }

        /** Android killed the page's process, for memory or because it crashed. Without this the whole app dies. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view !== webView) return true
            Log.w(TAG, "Page process gone, crashed: ${detail.didCrash()}")
            destroyWebView()
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return true // onStart brings it back
            val now = SystemClock.elapsedRealtime()
            val again = lastCrash != 0L && now - lastCrash < CRASH_WINDOW
            lastCrash = now
            createWebView()
            if (again) {
                pageFailed = true
                overlay.problem(
                    getString(R.string.shell_crashed),
                    R.string.shell_without_scripts to ::startWithoutScripts,
                    R.string.shell_retry to { load(reload = false) },
                )
            } else {
                load(reload = false)
            }
            return true
        }
    }

    private inner class PageChrome : WebChromeClient() {
        /** Everything the game opens in a new window lives elsewhere: wiki, Discord, checkout */
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!isUserGesture) return false
            catchNewWindow(view, resultMsg, ::openSite)
            return true
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams) =
            files.choose(callback, params)
    }

    // ── back ──

    private val onBack = object : OnBackPressedCallback(true) {
        private var leave: Runnable? = null // set while the page is being asked
        private var askedAt = 0L

        /** The page is about to go, and it won't answer any more */
        fun forget() {
            webView?.removeCallbacks(leave)
            leave = null
        }

        override fun handleOnBackPressed() {
            val view = webView
            if (view == null || overlay.isShowing) { moveTaskToBack(true); return }
            // A page that is stuck must not take the Back button with it: pressing again leaves right away
            leave?.let {
                // On the way to the characters the page can take a moment, and two quick presses are not meant to leave
                if (settings.backToCharacters && SystemClock.uptimeMillis() - askedAt < BACK_TWICE) return
                view.removeCallbacks(it)
                it.run()
                return
            }
            val waiting = Runnable { leave = null; leavePage(view) }
            leave = waiting
            askedAt = SystemClock.uptimeMillis()
            view.postDelayed(waiting, BACK_TIMEOUT)
            view.evaluateJavascript("!!(window.__mwiApp&&window.__mwiApp.back())") { closed ->
                if (leave !== waiting) return@evaluateJavascript
                view.removeCallbacks(waiting)
                if (closed == "true") leave = null else waiting.run()
            }
        }
    }

    /** Nothing left to close: side pages like the rules go back to the game, the game itself goes to the background */
    private fun leavePage(view: WebView) {
        val path = view.url?.let { Uri.parse(it).path }.orEmpty()
        if (path !in MAIN_PATHS && view.canGoBack()) view.goBack() else moveTaskToBack(true)
    }

    // ── what a phone can do ──

    private fun haptic(kind: String) {
        if (overlay.floating || !hasWindowFocus() || !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        val fight = kind == "hit" || kind == "crit" || kind == "kill" || kind == "down"
        val enabled = if (fight) settings.fightHaptics else settings.haptics
        if (!enabled) return
        val view = webView ?: return
        when (kind) {
            "tap" -> { view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP); return }
            "pin" -> { view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); return }
        }
        if (Settings.System.getInt(contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) == 0) return
        val vibrator = getSystemService<Vibrator>()?.takeIf { it.hasVibrator() } ?: return
        val effect = when (kind) {
            "hit" -> if (Build.VERSION.SDK_INT >= 29) VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                else VibrationEffect.createOneShot(12, 70)
            "crit", "kill" -> if (Build.VERSION.SDK_INT >= 29) VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
                else VibrationEffect.createOneShot(35, 200)
            "down" -> VibrationEffect.createOneShot(160, VibrationEffect.DEFAULT_AMPLITUDE)
            "level" -> VibrationEffect.createWaveform(longArrayOf(0, 30, 60, 45), -1)
            "drop" -> VibrationEffect.createWaveform(longArrayOf(0, 20, 40, 20, 40, 60), -1)
            "big" -> VibrationEffect.createWaveform(longArrayOf(0, 40, 50, 40, 50, 140), -1)
            else -> return
        }
        vibrator.vibrate(effect)
    }

    /** Sites that the user's scripts also run on open inside the app, because the scripts only exist here */
    private fun openSite(uri: Uri) {
        lifecycleScope.launch {
            val address = uri.toString()
            val isForScripts = try {
                uri.scheme == "https" && engine?.matches(address) == true
            } catch (e: IOException) {
                false
            }
            if (isForScripts) {
                startActivity(SiteActivity.intent(this@MainActivity, address))
            } else {
                openOutside(uri)
            }
        }
    }

    private fun openOutside(uri: Uri) {
        if (!openLink(uri)) toast(R.string.error_no_browser)
    }

    private fun toast(text: Int) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()

    private fun showScripts() =
        openScripts.launch(Intent(this, ScriptManagerActivity::class.java).putExtra(ScriptManagerActivity.EXTRA_IN_GAME, gameShowing))

    // ── window ──

    // All our screens, links and both file pickers come through here, including ActivityResult launchers.
    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        opening = true
        updateFloating()
        try {
            super.startActivityForResult(intent, requestCode, options)
        } catch (e: RuntimeException) {
            opening = false
            updateFloating()
            throw e
        }
    }

    private fun canFloat() = settings.floating && gameShowing && watchable && !opening &&
        !overlay.floating && !overlay.isShowing && !isFinishing

    private fun floatingParams(): PictureInPictureParams.Builder {
        val params = PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9))
        val page = Rect()
        if (webView?.getGlobalVisibleRect(page) == true) params.setSourceRectHint(page)
        return params
    }

    private fun updateFloating() {
        if (Build.VERSION.SDK_INT < 31 || !settings.supportsFloating || overlay.floating || isDestroyed) return
        try {
            setPictureInPictureParams(floatingParams().setAutoEnterEnabled(canFloat()).build())
        } catch (e: IllegalStateException) {
            Log.w(TAG, "Floating window unavailable", e)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= 31 || !canFloat() || getSystemService<PowerManager>()?.isInteractive != true) return
        try {
            enterPictureInPictureMode(floatingParams().build())
        } catch (e: IllegalStateException) {
            Log.w(TAG, "Could not enter floating window", e)
        }
    }

    private fun floatPage() {
        js("window.__mwiApp&&window.__mwiApp.floating(${overlay.floating})")
    }

    private fun setFloating(on: Boolean) {
        if (on == overlay.floating) return
        overlay.floating = on
        floatPage()
        if (on) {
            sounds.stream("")
            container.updatePadding(0, 0, 0, 0)
            updateNotice?.takeIf { it.isShownOrQueued }?.let { updated = true; it.dismiss() }
        } else {
            updateFloating()
            if (hasWindowFocus()) { offerView(); offerSound(); showUpdate() }
        }
        applyBars()
        ViewCompat.requestApplyInsets(root)
    }

    /** The page fills what the bars, the notch and the keyboard leave free; the splash runs behind all of them */
    private fun fitSystemBars() {
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            if (overlay.floating) return@setOnApplyWindowInsetsListener WindowInsetsCompat.CONSUMED
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            // Android 10 and older go on reserving the room of a status bar that is hidden
            val top = if (hidesStatusBar) insets.getInsets(WindowInsetsCompat.Type.displayCutout()).top else bars.top
            container.updatePadding(bars.left, top, bars.right, maxOf(bars.bottom, keyboard.bottom))
            overlay.fit(bars)
            js("window.__mwiApp&&window.__mwiApp.keyboard(${insets.isVisible(WindowInsetsCompat.Type.ime())})")
            WindowInsetsCompat.CONSUMED
        }
    }

    /** The phone's own bars run on in the colour of ours. On its side a phone has no height to spare for the status bar. */
    private fun applyBars() {
        root.setBackgroundColor(pageBar ?: settings.theme.bar)
        val screen = resources.configuration
        val isLow = screen.orientation == Configuration.ORIENTATION_LANDSCAPE && screen.smallestScreenWidthDp < 480
        val hide = isLow && settings.mobileView && gameShowing && pageTheatre && !overlay.floating
        if (hide == hidesStatusBar) return
        hidesStatusBar = hide
        WindowCompat.getInsetsController(window, root).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            val bar = WindowInsetsCompat.Type.statusBars()
            if (hide) hide(bar) else show(bar)
        }
        ViewCompat.requestApplyInsets(root)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyBars()
    }

    companion object {
        const val ACTION_WITHOUT_SCRIPTS = "com.mcpeyen.unofficialmilkywayidle.WITHOUT_SCRIPTS"
        private const val TAG = "MainActivity"
        private const val COUNTED_START = "counted_start"
        private const val WITHOUT_SCRIPTS = "without_scripts"
        private val COLOR = Regex("#[0-9a-f]{6}")
        private const val OFFER_AFTER = 3
        private const val SLOW_AFTER = 15_000L
        private const val SNACKBAR_TIME = 10_000
        private const val RETRY_AFTER = 4_000L
        private const val RETRY_AT_MOST = 60_000L
        private const val CRASH_WINDOW = 90_000L
        private const val BACK_TIMEOUT = 2000L
        private const val BACK_TWICE = 1000L
        private val MAIN_PATHS = setOf("", "/", "/game", "/characterSelect")
    }
}
