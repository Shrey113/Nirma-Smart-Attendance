package com.shrey.nirmasmartattendance

import android.animation.ValueAnimator
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.animation.DecelerateInterpolator
import android.webkit.URLUtil
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.Autocomplete
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.StorageController
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebResponse

class MainActivity : Activity() {

    private data class BrowserTab(
        val id: Int,
        val session: GeckoSession,
        var title: String = "Nirma MIS",
        var url: String = PORTAL_URL,
        var canGoBack: Boolean = false
    )

    private lateinit var rootLayout: LinearLayout
    private lateinit var topBarContainer: View
    private lateinit var geckoView: GeckoView
    private lateinit var runtime: GeckoRuntime
    private lateinit var loginVault: SecureLoginVault
    private lateinit var progressBar: ProgressBar
    private lateinit var titleView: TextView
    private lateinit var subtitleView: TextView
    private lateinit var backButton: ImageButton
    private lateinit var moreButton: ImageButton
    private lateinit var fullscreenExitBtn: ImageButton

    private val tabs = mutableListOf<BrowserTab>()
    private var activeTabIndex = -1
    private var nextTabId = 1
    private var installedExtension: WebExtension? = null
    private var isFullScreen = false
    private var isOverlayOpen = false
    private var isTopBarHidden = false
    private var topBarAnimator: ValueAnimator? = null

    private var pendingFilePrompt: GeckoSession.PromptDelegate.FilePrompt? = null
    private var pendingFileResult: GeckoResult<GeckoSession.PromptDelegate.PromptResponse>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        currentActivityRef = java.lang.ref.WeakReference(this)
        window.decorView.setBackgroundColor(Color.WHITE)

        loginVault = getOrCreateVault(applicationContext)
        runtime = getOrCreateRuntime(applicationContext)
        runtime.settings.loginAutofillEnabled = true
        runtime.setAutocompleteStorageDelegate(createLoginStorageDelegate())
        installBuiltInExtension()

        val outerFrame = FrameLayout(this).apply {
            setBackgroundColor(Color.WHITE)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        rootLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            fitsSystemWindows = true
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        topBarContainer = buildTopBar()
        rootLayout.addView(topBarContainer)

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
            progressDrawable.setTint(Color.parseColor("#2563EB"))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(2)
            )
        }
        rootLayout.addView(progressBar)

        geckoView = GeckoView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }
        rootLayout.addView(geckoView)
        outerFrame.addView(rootLayout)

        fullscreenExitBtn = makeIconButton(R.drawable.ic_more, "Menu", "#E6FFFFFF") {
            showMoreMenu(fullscreenExitBtn)
        }.apply {
            visibility = View.GONE
            elevation = dp(4).toFloat()
            layoutParams = FrameLayout.LayoutParams(dp(36), dp(36)).apply {
                gravity = Gravity.TOP or Gravity.END
                topMargin = dp(12)
                marginEnd = dp(12)
            }
        }
        outerFrame.addView(fullscreenExitBtn)

        setContentView(outerFrame)
        openNewTab(PORTAL_URL, select = true)
    }

    private fun installBuiltInExtension() {
        runtime.webExtensionController
            .ensureBuiltIn(EXT_ASSET_URI, EXT_ID)
            .accept(
                { ext ->
                    runOnUiThread {
                        installedExtension = ext
                        ext?.setMessageDelegate(object : WebExtension.MessageDelegate {
                            override fun onMessage(
                                nativeApp: String,
                                message: Any,
                                sender: WebExtension.MessageSender
                            ): GeckoResult<Any?>? {
                                if (message is Map<*, *> && message["type"] == "OVERLAY_STATE") {
                                    val open = message["open"] as? Boolean ?: false
                                    runOnUiThread {
                                        isOverlayOpen = open
                                        syncTopBarVisibility(animate = true)
                                    }
                                }
                                return GeckoResult.fromValue(null)
                            }
                        }, "nsa_app")
                        ext?.setTabDelegate(object : WebExtension.TabDelegate {
                            override fun onNewTab(
                                source: WebExtension,
                                createDetails: WebExtension.CreateTabDetails
                            ): GeckoResult<GeckoSession>? {
                                val targetUrl = createDetails.url ?: PORTAL_URL
                                val tab = createBrowserTab(targetUrl)
                                tabs.add(tab)
                                switchToTab(tabs.lastIndex)
                                return GeckoResult.fromValue(tab.session)
                            }
                        })
                    }
                },
                { err ->
                    runOnUiThread {
                        Toast.makeText(
                            this,
                            "Extension load error: ${err?.message ?: "unknown"}",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            )
    }

    private fun buildTopBar(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(dp(8), 0, dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(46)
            )
        }

        backButton = makeIconButton(R.drawable.ic_back, "Back") {
            val active = activeTab() ?: return@makeIconButton
            if (active.canGoBack) {
                active.session.goBack()
            } else if (tabs.size > 1) {
                closeTab(activeTabIndex)
            } else {
                Toast.makeText(this, "Already at first page", Toast.LENGTH_SHORT).show()
            }
        }
        bar.addView(backButton)

        val refreshBtn = makeIconButton(R.drawable.ic_refresh, "Reload (Long-press to Reset Session)") {
            activeTab()?.session?.reload()
        }.apply {
            setOnLongClickListener {
                confirmResetSession()
                true
            }
        }
        bar.addView(refreshBtn)

        val logo = ImageView(this).apply {
            setImageResource(R.drawable.app_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(dp(24), dp(24)).apply {
                marginStart = dp(6)
                marginEnd = dp(8)
            }
        }
        bar.addView(logo)

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleView = TextView(this).apply {
            text = "Smart Attendance"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            paint.isFakeBoldText = true
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        subtitleView = TextView(this).apply {
            text = "mis.nirmauni.ac.in"
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        titleCol.addView(titleView)
        titleCol.addView(subtitleView)
        bar.addView(titleCol)

        moreButton = makeIconButton(R.drawable.ic_more, "More Options") {
            showMoreMenu(moreButton)
        }.apply {
            layoutParams = (layoutParams as LinearLayout.LayoutParams).apply {
                marginEnd = 0
            }
        }
        bar.addView(moreButton)

        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(bar)
            addView(View(this@MainActivity).apply {
                setBackgroundColor(Color.parseColor("#E5E7EB"))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    1
                )
            })
        }
    }

    private fun makeIconButton(
        iconRes: Int,
        desc: String,
        bgHex: String = "#F3F4F6",
        onClick: () -> Unit
    ): ImageButton {
        val bg = GradientDrawable().apply {
            cornerRadius = dp(8).toFloat()
            setColor(Color.parseColor(bgHex))
        }
        return ImageButton(this).apply {
            setImageResource(iconRes)
            contentDescription = desc
            background = bg
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            setPadding(dp(7), dp(7), dp(7), dp(7))
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply {
                marginEnd = dp(4)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun createBrowserTab(initialUrl: String): BrowserTab {
        val session = GeckoSession()
        val tab = BrowserTab(id = nextTabId++, session = session, url = initialUrl)
        attachDelegates(tab)
        session.open(runtime)
        if (initialUrl.isNotBlank()) {
            session.loadUri(initialUrl)
        }
        return tab
    }

    private fun openNewTab(url: String, select: Boolean) {
        val tab = createBrowserTab(url)
        tabs.add(tab)
        if (select) {
            switchToTab(tabs.lastIndex)
        } else {
            updateToolbarState()
        }
    }

    private fun switchToTab(index: Int) {
        if (index !in tabs.indices) return
        activeTabIndex = index
        geckoView.setSession(tabs[index].session)
        updateToolbarState()
    }

    private fun closeTab(index: Int) {
        if (index !in tabs.indices) return
        if (tabs.size <= 1) {
            tabs[0].session.loadUri(PORTAL_URL)
            return
        }
        val removed = tabs.removeAt(index)
        removed.session.close()
        val nextIndex = activeTabIndex.coerceAtMost(tabs.lastIndex)
        switchToTab(nextIndex)
    }

    private fun activeTab(): BrowserTab? = tabs.getOrNull(activeTabIndex)

    private fun updateToolbarState() {
        val tab = activeTab() ?: return
        backButton.alpha = if (tab.canGoBack || tabs.size > 1) 1f else 0.4f
        titleView.text = tab.title.ifBlank { "Smart Attendance" }
        subtitleView.text = if (tab.url.startsWith("moz-extension://")) {
            "Intelligence Dashboard"
        } else {
            val host = runCatching { Uri.parse(tab.url).host }.getOrNull()
            if (!host.isNullOrBlank()) host else tab.url
        }
        syncTopBarVisibility(animate = true)
    }

    private fun syncTopBarVisibility(animate: Boolean) {
        val onExtensionPage = activeTab()?.url?.startsWith("moz-extension://") == true
        val shouldHide = isFullScreen || isOverlayOpen || onExtensionPage
        if (shouldHide == isTopBarHidden) return
        isTopBarHidden = shouldHide

        val fullHeight = dp(46) + 1
        topBarAnimator?.cancel()

        if (!animate) {
            topBarContainer.layoutParams = topBarContainer.layoutParams.apply {
                height = if (shouldHide) 0 else fullHeight
            }
            topBarContainer.alpha = if (shouldHide) 0f else 1f
            topBarContainer.translationY = if (shouldHide) -dp(14).toFloat() else 0f
            topBarContainer.visibility = if (shouldHide) View.GONE else View.VISIBLE
            topBarContainer.requestLayout()
            return
        }

        if (!shouldHide) {
            topBarContainer.visibility = View.VISIBLE
        }
        val startHeight = if (topBarContainer.visibility == View.GONE) 0 else topBarContainer.height.takeIf { it > 0 } ?: if (shouldHide) fullHeight else 0
        val endHeight = if (shouldHide) 0 else fullHeight
        val startAlpha = topBarContainer.alpha
        val endAlpha = if (shouldHide) 0f else 1f
        val startY = topBarContainer.translationY
        val endY = if (shouldHide) -dp(14).toFloat() else 0f

        topBarAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 230L
            interpolator = DecelerateInterpolator()
            addUpdateListener { anim ->
                val t = anim.animatedValue as Float
                topBarContainer.layoutParams = topBarContainer.layoutParams.apply {
                    height = (startHeight + (endHeight - startHeight) * t).toInt()
                }
                topBarContainer.alpha = startAlpha + (endAlpha - startAlpha) * t
                topBarContainer.translationY = startY + (endY - startY) * t
                topBarContainer.requestLayout()
                if (t >= 1f && shouldHide) {
                    topBarContainer.visibility = View.GONE
                }
            }
            start()
        }
    }

    private fun attachDelegates(tab: BrowserTab) {
        val session = tab.session

        session.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onProgressChange(s: GeckoSession, progress: Int) {
                if (activeTab()?.session !== s) return
                if (progress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = progress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onPageStart(s: GeckoSession, url: String) {
                tab.url = url
                if (activeTab()?.session === s) updateToolbarState()
            }

            override fun onPageStop(s: GeckoSession, success: Boolean) {
                if (activeTab()?.session === s) {
                    progressBar.visibility = View.GONE
                    updateToolbarState()
                }
            }
        }

        session.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onCanGoBack(s: GeckoSession, canGoBack: Boolean) {
                tab.canGoBack = canGoBack
                if (activeTab()?.session === s) updateToolbarState()
            }

            override fun onLocationChange(
                s: GeckoSession,
                url: String?,
                perms: List<GeckoSession.PermissionDelegate.ContentPermission>,
                hasUserGesture: Boolean
            ) {
                if (!url.isNullOrBlank()) {
                    tab.url = url
                    if (activeTab()?.session === s) updateToolbarState()
                }
            }

            override fun onLoadRequest(
                s: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest
            ): GeckoResult<AllowOrDeny> {
                val uri = Uri.parse(request.uri)
                val scheme = uri.scheme?.lowercase() ?: ""
                if (scheme == "tel" || scheme == "mailto" || scheme == "intent") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    return GeckoResult.fromValue(AllowOrDeny.DENY)
                }
                return GeckoResult.fromValue(AllowOrDeny.ALLOW)
            }

            override fun onNewSession(s: GeckoSession, uri: String): GeckoResult<GeckoSession> {
                val newTab = BrowserTab(id = nextTabId++, session = GeckoSession(), url = uri)
                attachDelegates(newTab)
                newTab.session.open(runtime)
                tabs.add(newTab)
                switchToTab(tabs.lastIndex)
                return GeckoResult.fromValue(newTab.session)
            }
        }

        session.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onTitleChange(s: GeckoSession, title: String?) {
                if (!title.isNullOrBlank()) {
                    tab.title = title
                    if (activeTab()?.session === s) updateToolbarState()
                }
            }

            override fun onExternalResponse(s: GeckoSession, response: WebResponse) {
                startDownload(response.uri)
            }
        }

        session.promptDelegate = createPromptDelegate()
    }

    private fun createPromptDelegate(): GeckoSession.PromptDelegate {
        return object : GeckoSession.PromptDelegate {
            override fun onAlertPrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.AlertPrompt
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(prompt.title ?: "Notice")
                    .setMessage(prompt.message ?: "")
                    .setPositiveButton("OK") { _, _ -> result.complete(prompt.dismiss()) }
                    .setOnCancelListener { result.complete(prompt.dismiss()) }
                    .show()
                return result
            }

            override fun onButtonPrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.ButtonPrompt
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(prompt.title ?: "Confirm")
                    .setMessage(prompt.message ?: "")
                    .setPositiveButton("OK") { _, _ ->
                        result.complete(prompt.confirm(GeckoSession.PromptDelegate.ButtonPrompt.Type.POSITIVE))
                    }
                    .setNegativeButton("Cancel") { _, _ ->
                        result.complete(prompt.confirm(GeckoSession.PromptDelegate.ButtonPrompt.Type.NEGATIVE))
                    }
                    .setOnCancelListener { result.complete(prompt.dismiss()) }
                    .show()
                return result
            }

            override fun onTextPrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.TextPrompt
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                val input = EditText(this@MainActivity).apply {
                    setText(prompt.defaultValue ?: "")
                }
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(prompt.title ?: "Input")
                    .setMessage(prompt.message ?: "")
                    .setView(input)
                    .setPositiveButton("OK") { _, _ ->
                        result.complete(prompt.confirm(input.text.toString()))
                    }
                    .setNegativeButton("Cancel") { _, _ -> result.complete(prompt.dismiss()) }
                    .setOnCancelListener { result.complete(prompt.dismiss()) }
                    .show()
                return result
            }

            override fun onChoicePrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.ChoicePrompt
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                val choices = prompt.choices
                val labels = choices.map { it.label }.toTypedArray()
                val checkedIdx = choices.indexOfFirst { it.selected }.coerceAtLeast(0)
                AlertDialog.Builder(this@MainActivity)
                    .setTitle(prompt.title ?: "Select")
                    .setSingleChoiceItems(labels, checkedIdx) { dialog, which ->
                        result.complete(prompt.confirm(choices[which]))
                        dialog.dismiss()
                    }
                    .setNegativeButton("Cancel") { _, _ -> result.complete(prompt.dismiss()) }
                    .setOnCancelListener { result.complete(prompt.dismiss()) }
                    .show()
                return result
            }

            override fun onFilePrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.FilePrompt
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                pendingFilePrompt = prompt
                pendingFileResult = result
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = prompt.mimeTypes?.firstOrNull() ?: "*/*"
                }
                try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(intent, FILE_CHOOSER_REQ)
                } catch (_: Exception) {
                    pendingFilePrompt = null
                    pendingFileResult = null
                    result.complete(prompt.dismiss())
                }
                return result
            }

            override fun onLoginSave(
                session: GeckoSession,
                request: GeckoSession.PromptDelegate.AutocompleteRequest<Autocomplete.LoginSaveOption>
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val option = request.options.firstOrNull()
                    ?: return GeckoResult.fromValue(request.dismiss())
                val entry = option.value
                val host = runCatching { Uri.parse(entry.origin).host }.getOrNull() ?: entry.origin
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Save Login?")
                    .setMessage("Save encrypted login for $host?\nUsername: ${entry.username.ifBlank { "(empty)" }}")
                    .setPositiveButton("Save") { _, _ ->
                        result.complete(request.confirm(option))
                    }
                    .setNegativeButton("Not now") { _, _ ->
                        result.complete(request.dismiss())
                    }
                    .setOnCancelListener { result.complete(request.dismiss()) }
                    .show()
                return result
            }

            override fun onLoginSelect(
                session: GeckoSession,
                request: GeckoSession.PromptDelegate.AutocompleteRequest<Autocomplete.LoginSelectOption>
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val options = request.options
                if (options.isEmpty()) return GeckoResult.fromValue(request.dismiss())
                val labels = options.map {
                    it.value.username.ifBlank { "(Saved account)" }
                }.toTypedArray()
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Autofill Saved Login")
                    .setItems(labels) { _, which ->
                        result.complete(request.confirm(options[which]))
                    }
                    .setNegativeButton("Cancel") { _, _ -> result.complete(request.dismiss()) }
                    .setOnCancelListener { result.complete(request.dismiss()) }
                    .show()
                return result
            }
        }
    }

    private fun createLoginStorageDelegate(): Autocomplete.StorageDelegate {
        return object : Autocomplete.StorageDelegate {
            override fun onLoginFetch(domain: String): GeckoResult<Array<Autocomplete.LoginEntry>> {
                if (!loginVault.hasSavedEntriesForDomain(domain)) {
                    return GeckoResult.fromValue(emptyArray())
                }
                if (loginVault.isUnlockedForSession) {
                    return GeckoResult.fromValue(loginVault.fetchForDomain(domain).toTypedArray())
                }
                val act = currentActivityRef?.get()
                if (act == null || act.isFinishing || act.isDestroyed) {
                    return GeckoResult.fromValue(emptyArray())
                }
                val result = GeckoResult<Array<Autocomplete.LoginEntry>>()
                act.runOnUiThread {
                    loginVault.verifyUnlock(
                        activity = act,
                        reason = "Authenticate to autofill $domain",
                        onUnlocked = {
                            result.complete(loginVault.fetchForDomain(domain).toTypedArray())
                        },
                        onDenied = {
                            result.complete(emptyArray())
                        }
                    )
                }
                return result
            }

            override fun onLoginSave(login: Autocomplete.LoginEntry) {
                loginVault.saveLogin(login)
            }
        }
    }

    private fun openDashboardTab() {
        val baseUrl = installedExtension?.metaData?.baseUrl
        if (baseUrl.isNullOrBlank()) {
            Toast.makeText(this, "Extension is still initializing...", Toast.LENGTH_SHORT).show()
            return
        }
        val dashUrl = "${baseUrl}dashboard/dashboard.html"
        val existingIdx = tabs.indexOfFirst { it.url.startsWith(dashUrl) }
        if (existingIdx >= 0) {
            switchToTab(existingIdx)
        } else {
            openNewTab(dashUrl, select = true)
        }
    }

    private fun showMoreMenu(anchor: View) {
        val menu = PopupMenu(this, anchor)
        menu.menu.add(0, 1, 0, "Open Full Dashboard")
        menu.menu.add(0, 2, 1, "Open Calendar")
        menu.menu.add(0, 3, 2, if (isFullScreen) "Exit Full Screen" else "Open Full Screen")
        menu.menu.add(0, 4, 3, "Reset Session / Passwords")
        menu.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                1 -> openDashboardTab()
                2 -> openCalendarModal()
                3 -> setFullScreen(!isFullScreen)
                4 -> confirmResetSession()
            }
            true
        }
        menu.show()
    }

    private fun openCalendarModal() {
        val tab = activeTab()
        if (tab == null || !tab.url.contains("nirmauni.ac.in", ignoreCase = true)) {
            Toast.makeText(this, "Open Nirma MIS attendance page first", Toast.LENGTH_SHORT).show()
            return
        }
        tab.session.loadUri(
            "javascript:(function(){window.dispatchEvent(new CustomEvent('nsa-android-action',{detail:{action:'OPEN_CALENDAR_MODAL'}}));})();"
        )
    }

    private fun setFullScreen(enable: Boolean) {
        isFullScreen = enable
        syncTopBarVisibility(animate = true)
        fullscreenExitBtn.visibility = if (enable) View.VISIBLE else View.GONE
        rootLayout.fitsSystemWindows = !enable
        rootLayout.requestApplyInsets()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val controller = window.insetsController ?: return
            if (enable) {
                controller.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                controller.systemBarsBehavior =
                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            } else {
                controller.show(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (enable) {
                View.SYSTEM_UI_FLAG_FULLSCREEN or
                    View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            } else {
                View.SYSTEM_UI_FLAG_VISIBLE
            }
        }
    }

    private fun confirmResetSession() {
        AlertDialog.Builder(this)
            .setTitle("Reset Browser Session?")
            .setMessage("Clear saved cookies and site data, or wipe saved passwords?")
            .setPositiveButton("Clear Cookies") { _, _ ->
                runtime.storageController
                    .clearData(StorageController.ClearFlags.COOKIES or StorageController.ClearFlags.SITE_DATA)
                    .accept({
                        runOnUiThread {
                            activeTab()?.session?.loadUri(PORTAL_URL)
                        }
                    }, null)
            }
            .setNeutralButton("Clear Passwords") { _, _ ->
                loginVault.clearAll()
                Toast.makeText(this, "Saved passwords cleared", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun startDownload(url: String) {
        try {
            val fileName = URLUtil.guessFileName(url, null, null)
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setTitle(fileName)
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                try {
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                } catch (_: SecurityException) {
                    setDestinationInExternalFilesDir(this@MainActivity, Environment.DIRECTORY_DOWNLOADS, fileName)
                }
            }
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            Toast.makeText(this, "Downloading $fileName...", Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            Toast.makeText(this, "Download failed", Toast.LENGTH_SHORT).show()
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == SecureLoginVault.UNLOCK_CREDENTIAL_REQ) {
            loginVault.handleCredentialActivityResult(resultCode)
            return
        }
        if (requestCode == FILE_CHOOSER_REQ) {
            val prompt = pendingFilePrompt
            val result = pendingFileResult
            pendingFilePrompt = null
            pendingFileResult = null
            if (prompt != null && result != null) {
                val uri = data?.data
                if (resultCode == RESULT_OK && uri != null) {
                    result.complete(prompt.confirm(this, uri))
                } else {
                    result.complete(prompt.dismiss())
                }
            }
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (isFullScreen) {
            setFullScreen(false)
            return
        }
        val active = activeTab()
        if (active != null && active.canGoBack) {
            active.session.goBack()
        } else if (tabs.size > 1) {
            closeTab(activeTabIndex)
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        tabs.forEach { it.session.close() }
        tabs.clear()
        super.onDestroy()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

    companion object {
        private const val PORTAL_URL = "https://mis.nirmauni.ac.in/"
        private const val EXT_ASSET_URI = "resource://android/assets/ext/"
        private const val EXT_ID = "nirma-smart-attendance@shrey113"
        private const val FILE_CHOOSER_REQ = 1001

        @Volatile
        private var sharedRuntime: GeckoRuntime? = null

        @Volatile
        private var sharedVault: SecureLoginVault? = null

        @Volatile
        private var currentActivityRef: java.lang.ref.WeakReference<MainActivity>? = null

        private fun getOrCreateVault(appContext: Context): SecureLoginVault {
            return sharedVault ?: synchronized(this) {
                sharedVault ?: SecureLoginVault(appContext).also { sharedVault = it }
            }
        }

        private fun getOrCreateRuntime(appContext: Context): GeckoRuntime {
            return sharedRuntime ?: synchronized(this) {
                sharedRuntime ?: GeckoRuntime.create(
                    appContext,
                    GeckoRuntimeSettings.Builder()
                        .consoleOutput(true)
                        .javaScriptEnabled(true)
                        .build()
                ).also { sharedRuntime = it }
            }
        }
    }
}
