package com.shrey.nirmasmartattendance

import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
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
        var title: String = "",
        var url: String = PORTAL_URL,
        var canGoBack: Boolean = false
    )

    private lateinit var rootLayout: LinearLayout
    private lateinit var topBarContainer: View
    private lateinit var geckoView: GeckoView
    private lateinit var runtime: GeckoRuntime
    private lateinit var loginVault: SecureLoginVault
    private lateinit var progressBar: ProgressBar
    private lateinit var siteIconView: ImageView
    private lateinit var titleView: TextView
    private lateinit var subtitleView: TextView
    private lateinit var backButton: ImageButton
    private lateinit var moreButton: ImageButton
    private lateinit var fullscreenExitBtn: ImageButton

    private val faviconExecutor = Executors.newSingleThreadExecutor()
    private val faviconCache = ConcurrentHashMap<String, Bitmap>()
    private val faviconInFlight = ConcurrentHashMap.newKeySet<String>()

    private val tabs = mutableListOf<BrowserTab>()
    private var activeTabIndex = -1
    private var nextTabId = 1
    private var installedExtension: WebExtension? = null
    private var isFullScreen = false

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

        siteIconView = ImageView(this).apply {
            setImageResource(R.drawable.app_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            layoutParams = LinearLayout.LayoutParams(dp(24), dp(24)).apply {
                marginStart = dp(6)
                marginEnd = dp(8)
            }
        }
        bar.addView(siteIconView)

        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        titleView = TextView(this).apply {
            text = "mis.nirmauni.ac.in"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            paint.isFakeBoldText = true
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        subtitleView = TextView(this).apply {
            text = PORTAL_URL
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

        if (tab.url.startsWith("moz-extension://")) {
            siteIconView.setImageResource(R.drawable.app_logo)
            titleView.text = tab.title.ifBlank { "Nirma Smart Attendance" }
            subtitleView.text = tab.url
            return
        }

        val parsed = runCatching { Uri.parse(tab.url) }.getOrNull()
        val host = parsed?.host?.lowercase().orEmpty()
        titleView.text = tab.title.ifBlank { host.ifBlank { tab.url } }
        subtitleView.text = tab.url
        updateSiteFavicon(parsed, host)
    }

    private fun updateSiteFavicon(uri: Uri?, host: String) {
        if (host.isBlank() || uri == null) {
            siteIconView.setImageResource(R.drawable.app_logo)
            return
        }
        faviconCache[host]?.let {
            siteIconView.setImageBitmap(it)
            return
        }
        siteIconView.setImageResource(R.drawable.app_logo)
        if (!faviconInFlight.add(host)) return

        val scheme = uri.scheme ?: "https"
        val origin = "$scheme://$host"
        faviconExecutor.execute {
            val candidates = buildList {
                if (host.endsWith("nirmauni.ac.in")) {
                    add("$origin/images/NULogo.png")
                }
                add("$origin/favicon.ico")
                add("https://www.google.com/s2/favicons?domain=${URLEncoder.encode(host, "UTF-8")}&sz=64")
            }
            var bmp: Bitmap? = null
            for (iconUrl in candidates) {
                bmp = fetchBitmap(iconUrl)
                if (bmp != null) break
            }
            faviconInFlight.remove(host)
            if (bmp != null) {
                faviconCache[host] = bmp
                runOnUiThread {
                    val currentHost = activeTab()?.url?.let { runCatching { Uri.parse(it).host?.lowercase() }.getOrNull() }
                    if (currentHost == host && ::siteIconView.isInitialized) {
                        siteIconView.setImageBitmap(bmp)
                    }
                }
            }
        }
    }

    private fun fetchBitmap(iconUrl: String): Bitmap? {
        return try {
            val conn = (URL(iconUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 4000
                readTimeout = 4000
                instanceFollowRedirects = true
            }
            conn.inputStream.use { stream ->
                BitmapFactory.decodeStream(stream)
            }
        } catch (_: Exception) {
            null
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
                showSaveLoginBottomSheet(
                    host = host,
                    username = entry.username.ifBlank { "(empty)" },
                    onSave = { result.complete(request.confirm(option)) },
                    onDismiss = { result.complete(request.dismiss()) }
                )
                return result
            }

            override fun onLoginSelect(
                session: GeckoSession,
                request: GeckoSession.PromptDelegate.AutocompleteRequest<Autocomplete.LoginSelectOption>
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val options = request.options
                if (options.isEmpty()) return GeckoResult.fromValue(request.dismiss())
                if (options.size == 1) {
                    scheduleAutoLoginSubmit()
                    return GeckoResult.fromValue(request.confirm(options[0]))
                }
                val labels = options.map {
                    it.value.username.ifBlank { "(Saved account)" }
                }.toTypedArray()
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                AlertDialog.Builder(this@MainActivity)
                    .setTitle("Autofill Saved Login")
                    .setItems(labels) { _, which ->
                        scheduleAutoLoginSubmit()
                        result.complete(request.confirm(options[which]))
                    }
                    .setNegativeButton("Cancel") { _, _ -> result.complete(request.dismiss()) }
                    .setOnCancelListener { result.complete(request.dismiss()) }
                    .show()
                return result
            }
        }
    }

    private fun showSaveLoginBottomSheet(
        host: String,
        username: String,
        onSave: () -> Unit,
        onDismiss: () -> Unit
    ) {
        if (isFinishing || isDestroyed) {
            onDismiss()
            return
        }
        var handled = false
        val dialog = Dialog(this)
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE)

        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(10), dp(20), dp(20))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadii = floatArrayOf(
                    dp(20).toFloat(), dp(20).toFloat(),
                    dp(20).toFloat(), dp(20).toFloat(),
                    0f, 0f, 0f, 0f
                )
            }
        }

        val handle = View(this).apply {
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#D1D5DB"))
                cornerRadius = dp(3).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(dp(38), dp(4)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(14)
            }
        }
        sheet.addView(handle)

        val title = TextView(this).apply {
            text = "Save Login?"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            paint.isFakeBoldText = true
        }
        sheet.addView(title)

        val subtitle = TextView(this).apply {
            text = "Autofill faster next time on $host"
            setTextColor(Color.parseColor("#6B7280"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(4); bottomMargin = dp(12) }
        }
        sheet.addView(subtitle)

        val userBox = TextView(this).apply {
            text = username
            setTextColor(Color.parseColor("#1F2937"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            paint.isFakeBoldText = true
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F3F4F6"))
                cornerRadius = dp(10).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(16) }
        }
        sheet.addView(userBox)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
        }

        val cancelBtn = TextView(this).apply {
            text = "Not now"
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#4B5563"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            paint.isFakeBoldText = true
            setPadding(dp(16), dp(10), dp(16), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F3F4F6"))
                cornerRadius = dp(10).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(8)
            }
            setOnClickListener {
                if (!handled) {
                    handled = true
                    dialog.dismiss()
                    onDismiss()
                }
            }
        }
        btnRow.addView(cancelBtn)

        val saveBtn = TextView(this).apply {
            text = "Save"
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            paint.isFakeBoldText = true
            setPadding(dp(16), dp(10), dp(16), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#2563EB"))
                cornerRadius = dp(10).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                if (!handled) {
                    handled = true
                    dialog.dismiss()
                    onSave()
                }
            }
        }
        btnRow.addView(saveBtn)
        sheet.addView(btnRow)

        dialog.setContentView(sheet)
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setGravity(Gravity.BOTTOM)
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        dialog.setOnCancelListener {
            if (!handled) {
                handled = true
                onDismiss()
            }
        }
        dialog.show()
    }

    private fun createLoginStorageDelegate(): Autocomplete.StorageDelegate {
        return object : Autocomplete.StorageDelegate {
            override fun onLoginFetch(domain: String): GeckoResult<Array<Autocomplete.LoginEntry>> {
                if (!loginVault.hasSavedEntriesForDomain(domain)) {
                    return GeckoResult.fromValue(emptyArray())
                }
                val autoLoginUser = loginVault.getAutoLoginUsername(domain)
                if (!autoLoginUser.isNullOrBlank()) {
                    val allEntries = loginVault.fetchForDomain(domain)
                    val matched = allEntries.filter { it.username == autoLoginUser }
                    val chosen = matched.ifEmpty { allEntries }
                    if (chosen.isNotEmpty()) {
                        currentActivityRef?.get()?.runOnUiThread { scheduleAutoLoginSubmit() }
                    }
                    return GeckoResult.fromValue(chosen.toTypedArray())
                }
                if (loginVault.isUnlockedForSession) {
                    val entries = loginVault.fetchForDomain(domain)
                    if (entries.isNotEmpty()) scheduleAutoLoginSubmit()
                    return GeckoResult.fromValue(entries.toTypedArray())
                }
                val act = currentActivityRef?.get()
                if (act == null || act.isFinishing || act.isDestroyed) {
                    return GeckoResult.fromValue(emptyArray())
                }
                val hintUser = loginVault.peekPrimaryUsernameForDomain(domain)
                val reasonText = if (!hintUser.isNullOrBlank()) {
                    "Auto login for '$hintUser'"
                } else {
                    "Auto login for $domain"
                }
                val result = GeckoResult<Array<Autocomplete.LoginEntry>>()
                act.runOnUiThread {
                    loginVault.verifyUnlock(
                        activity = act,
                        reason = reasonText,
                        onUnlocked = {
                            val entries = loginVault.fetchForDomain(domain)
                            if (entries.isNotEmpty()) act.scheduleAutoLoginSubmit()
                            result.complete(entries.toTypedArray())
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

    private fun scheduleAutoLoginSubmit() {
        val tab = activeTab() ?: return
        tab.session.loadUri(
            """javascript:(function(){
              if (window.__nsa_auto_submitted_url === location.href) return;
              setTimeout(function() {
                if (window.__nsa_auto_submitted_url === location.href) return;
                var idBtn = document.querySelector('#identifierNext button, #identifierNext');
                var pwBtn = document.querySelector('#passwordNext button, #passwordNext');
                var pwInput = document.querySelector('input[type="password"]');
                var idInput = document.querySelector('input[type="email"], input[name="identifier"], input[type="text"]');
                var invalidEl = document.querySelector('input[aria-invalid="true"]');
                if (invalidEl && invalidEl.offsetParent !== null) return;
                if (pwInput && pwInput.value && pwInput.offsetParent !== null && pwBtn) {
                  window.__nsa_auto_submitted_url = location.href;
                  pwBtn.click();
                  return;
                }
                if (idInput && idInput.value && idInput.offsetParent !== null && idBtn && (!pwInput || pwInput.offsetParent === null)) {
                  window.__nsa_auto_submitted_url = location.href;
                  idBtn.click();
                }
              }, 350);
            })();""".trimIndent().replace("\n", " ")
        )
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
        val currentUrl = activeTab()?.url.orEmpty()
        val isAttendancePage = currentUrl.contains("StudentAttendanceReport", ignoreCase = true)
        if (isAttendancePage) {
            menu.menu.add(0, 1, 0, "Open Full Dashboard")
            menu.menu.add(0, 2, 1, "Open Calendar")
        }
        menu.menu.add(0, 3, 2, if (isFullScreen) "Exit Full Screen" else "Open Full Screen")
        menu.menu.add(0, 4, 3, "Session / Passwords")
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
        topBarContainer.visibility = if (enable) View.GONE else View.VISIBLE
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
        if (isFinishing || isDestroyed) return
        val dialog = Dialog(this)
        dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE)

        val screenHeight = resources.displayMetrics.heightPixels
        val sheetHeight = (screenHeight * 0.72f).toInt()

        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(10), dp(18), dp(16))
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadii = floatArrayOf(
                    dp(20).toFloat(), dp(20).toFloat(),
                    dp(20).toFloat(), dp(20).toFloat(),
                    0f, 0f, 0f, 0f
                )
            }
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                sheetHeight
            )
        }

        val handle = View(this).apply {
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#D1D5DB"))
                cornerRadius = dp(3).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(dp(40), dp(4)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(12)
            }
        }
        sheet.addView(handle)

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
        }
        val titleTv = TextView(this).apply {
            text = "Session & Passwords"
            setTextColor(Color.parseColor("#111827"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            paint.isFakeBoldText = true
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val closeBtn = TextView(this).apply {
            text = "Done"
            setTextColor(Color.parseColor("#2563EB"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            paint.isFakeBoldText = true
            setPadding(dp(10), dp(6), dp(4), dp(6))
            setOnClickListener { dialog.dismiss() }
        }
        headerRow.addView(titleTv)
        headerRow.addView(closeBtn)
        sheet.addView(headerRow)

        // Segmented 2-Tab Bar
        val tabBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(4), dp(4), dp(4), dp(4))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F1F5F9"))
                cornerRadius = dp(12).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
        }

        val cookiesTabBtn = TextView(this).apply {
            text = "Cookies & Sites"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            paint.isFakeBoldText = true
            setPadding(dp(10), dp(9), dp(10), dp(9))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val passwordsTabBtn = TextView(this).apply {
            text = "Passwords"
            gravity = Gravity.CENTER
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            paint.isFakeBoldText = true
            setPadding(dp(10), dp(9), dp(10), dp(9))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        tabBar.addView(cookiesTabBtn)
        tabBar.addView(passwordsTabBtn)
        sheet.addView(tabBar)

        val scrollView = android.widget.ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            isVerticalScrollBarEnabled = true
        }
        val listContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        }
        scrollView.addView(listContainer)
        sheet.addView(scrollView)

        val bottomActionBtn = TextView(this).apply {
            gravity = Gravity.CENTER
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            paint.isFakeBoldText = true
            setPadding(dp(16), dp(12), dp(16), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#DC2626"))
                cornerRadius = dp(12).toFloat()
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }
        sheet.addView(bottomActionBtn)

        fun styleTabs(selectedIndex: Int) {
            val activeBg = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(9).toFloat()
            }
            cookiesTabBtn.background = if (selectedIndex == 0) activeBg else null
            cookiesTabBtn.setTextColor(Color.parseColor(if (selectedIndex == 0) "#0F172A" else "#64748B"))
            passwordsTabBtn.background = if (selectedIndex == 1) activeBg else null
            passwordsTabBtn.setTextColor(Color.parseColor(if (selectedIndex == 1) "#0F172A" else "#64748B"))
        }

        fun makeCard(): LinearLayout = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F8FAFC"))
                cornerRadius = dp(12).toFloat()
                setStroke(dp(1), Color.parseColor("#E2E8F0"))
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(8) }
        }

        fun renderCookiesTab() {
            styleTabs(0)
            listContainer.removeAllViews()

            val hosts = linkedSetOf("mis.nirmauni.ac.in", "accounts.google.com", "nirmauni.ac.in")
            tabs.forEach { t ->
                runCatching { Uri.parse(t.url).host?.lowercase() }.getOrNull()?.let { h ->
                    if (h.isNotBlank() && !t.url.startsWith("moz-extension://")) hosts.add(h)
                }
            }
            hosts.addAll(loginVault.getKnownDomains())

            for (host in hosts) {
                val card = makeCard()
                val textCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                }
                textCol.addView(TextView(this).apply {
                    text = host
                    setTextColor(Color.parseColor("#0F172A"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    paint.isFakeBoldText = true
                })
                textCol.addView(TextView(this).apply {
                    text = "Cookies & site storage"
                    setTextColor(Color.parseColor("#64748B"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                })
                val clearSiteBtn = TextView(this).apply {
                    text = "Clear"
                    setTextColor(Color.parseColor("#DC2626"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    paint.isFakeBoldText = true
                    setPadding(dp(12), dp(7), dp(12), dp(7))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor("#FEF2F2"))
                        cornerRadius = dp(8).toFloat()
                    }
                    setOnClickListener {
                        runtime.storageController.clearDataFromHost(
                            host,
                            StorageController.ClearFlags.COOKIES or StorageController.ClearFlags.SITE_DATA
                        ).accept({
                            runOnUiThread {
                                Toast.makeText(this@MainActivity, "Cleared $host", Toast.LENGTH_SHORT).show()
                                activeTab()?.session?.reload()
                            }
                        }, null)
                    }
                }
                card.addView(textCol)
                card.addView(clearSiteBtn)
                listContainer.addView(card)
            }

            bottomActionBtn.visibility = View.VISIBLE
            bottomActionBtn.text = "Clear All Cookies & Reload"
            bottomActionBtn.setOnClickListener {
                runtime.storageController
                    .clearData(StorageController.ClearFlags.COOKIES or StorageController.ClearFlags.SITE_DATA)
                    .accept({
                        runOnUiThread {
                            dialog.dismiss()
                            activeTab()?.session?.loadUri(PORTAL_URL)
                        }
                    }, null)
            }
        }

        fun renderPasswordsTab() {
            styleTabs(1)
            listContainer.removeAllViews()

            val entries = loginVault.getAllEntries()
            if (entries.isEmpty()) {
                listContainer.addView(TextView(this).apply {
                    text = "No saved passwords yet."
                    gravity = Gravity.CENTER
                    setTextColor(Color.parseColor("#64748B"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    setPadding(dp(16), dp(36), dp(16), dp(36))
                })
                bottomActionBtn.visibility = View.GONE
                return
            }

            if (!loginVault.isUnlockedForSession) {
                val unlockCard = makeCard().apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
                unlockCard.addView(TextView(this).apply {
                    text = "${entries.size} saved login(s) locked"
                    setTextColor(Color.parseColor("#0F172A"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    paint.isFakeBoldText = true
                })
                unlockCard.addView(TextView(this).apply {
                    text = "Unlock with fingerprint or device PIN to view"
                    setTextColor(Color.parseColor("#64748B"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(4); bottomMargin = dp(12) }
                })
                unlockCard.addView(TextView(this).apply {
                    text = "Unlock Passwords"
                    setTextColor(Color.WHITE)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    paint.isFakeBoldText = true
                    setPadding(dp(18), dp(9), dp(18), dp(9))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor("#2563EB"))
                        cornerRadius = dp(9).toFloat()
                    }
                    setOnClickListener {
                        loginVault.verifyUnlock(
                            activity = this@MainActivity,
                            reason = "Unlock saved passwords",
                            onUnlocked = { runOnUiThread { renderPasswordsTab() } },
                            onDenied = { }
                        )
                    }
                })
                listContainer.addView(unlockCard)
                bottomActionBtn.visibility = View.GONE
                return
            }

            for (entry in entries) {
                val outerCard = makeCard().apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.NO_GRAVITY
                }
                val topRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                }
                val textCol = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                }
                val hostLabel = runCatching { Uri.parse(entry.origin).host }.getOrNull() ?: entry.origin
                textCol.addView(TextView(this).apply {
                    text = hostLabel
                    setTextColor(Color.parseColor("#2563EB"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    paint.isFakeBoldText = true
                })
                textCol.addView(TextView(this).apply {
                    text = entry.username.ifBlank { "(no username)" }
                    setTextColor(Color.parseColor("#0F172A"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                    paint.isFakeBoldText = true
                })
                var revealed = false
                val pwTv = TextView(this).apply {
                    text = "••••••••"
                    setTextColor(Color.parseColor("#475569"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                }
                textCol.addView(pwTv)

                val actionsCol = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                val toggleBtn = TextView(this).apply {
                    text = "Show"
                    setTextColor(Color.parseColor("#1D4ED8"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    paint.isFakeBoldText = true
                    setPadding(dp(10), dp(7), dp(10), dp(7))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor("#EFF6FF"))
                        cornerRadius = dp(8).toFloat()
                    }
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply { marginEnd = dp(6) }
                    setOnClickListener {
                        revealed = !revealed
                        pwTv.text = if (revealed) entry.password else "••••••••"
                        text = if (revealed) "Hide" else "Show"
                    }
                }
                val delBtn = TextView(this).apply {
                    text = "Delete"
                    setTextColor(Color.parseColor("#DC2626"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    paint.isFakeBoldText = true
                    setPadding(dp(10), dp(7), dp(10), dp(7))
                    background = GradientDrawable().apply {
                        setColor(Color.parseColor("#FEF2F2"))
                        cornerRadius = dp(8).toFloat()
                    }
                    setOnClickListener {
                        loginVault.deleteLogin(entry.origin, entry.username)
                        renderPasswordsTab()
                    }
                }
                actionsCol.addView(toggleBtn)
                actionsCol.addView(delBtn)
                topRow.addView(textCol)
                topRow.addView(actionsCol)
                outerCard.addView(topRow)

                val autoRow = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(0, dp(8), 0, 0)
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                }
                autoRow.addView(TextView(this).apply {
                    text = "Auto-Login (skip fingerprint)"
                    setTextColor(Color.parseColor("#475569"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                })
                val isAutoOn = loginVault.isAutoLoginEnabled(entry.origin, entry.username)
                val autoSwitch = android.widget.Switch(this).apply {
                    isChecked = isAutoOn
                    setOnCheckedChangeListener { buttonView, isChecked ->
                        if (!buttonView.isPressed) return@setOnCheckedChangeListener
                        if (!isChecked) {
                            loginVault.setAutoLoginAccount(entry.origin, null)
                            Toast.makeText(this@MainActivity, "Auto-Login disabled", Toast.LENGTH_SHORT).show()
                            renderPasswordsTab()
                            return@setOnCheckedChangeListener
                        }
                        buttonView.isChecked = false
                        AlertDialog.Builder(this@MainActivity)
                            .setTitle("Enable Auto-Login?")
                            .setMessage(
                                "This will sign into '${entry.username}' on $hostLabel automatically without asking for fingerprint each time.\n\n" +
                                    "Only one account per site can be active. Anyone holding your unlocked phone can log into this account."
                            )
                            .setPositiveButton("Confirm") { _, _ ->
                                loginVault.verifyUnlock(
                                    activity = this@MainActivity,
                                    reason = "Confirm Auto-Login for '${entry.username}'",
                                    forceReauth = true,
                                    onUnlocked = {
                                        loginVault.setAutoLoginAccount(entry.origin, entry.username)
                                        runOnUiThread {
                                            Toast.makeText(
                                                this@MainActivity,
                                                "Auto-Login enabled for ${entry.username}",
                                                Toast.LENGTH_SHORT
                                            ).show()
                                            renderPasswordsTab()
                                        }
                                    },
                                    onDenied = {
                                        runOnUiThread { renderPasswordsTab() }
                                    }
                                )
                            }
                            .setNegativeButton("Cancel") { _, _ -> renderPasswordsTab() }
                            .show()
                    }
                }
                autoRow.addView(autoSwitch)
                outerCard.addView(autoRow)
                listContainer.addView(outerCard)
            }

            bottomActionBtn.visibility = View.VISIBLE
            bottomActionBtn.text = "Clear All Passwords"
            bottomActionBtn.setOnClickListener {
                loginVault.clearAll()
                Toast.makeText(this, "All saved passwords cleared", Toast.LENGTH_SHORT).show()
                renderPasswordsTab()
            }
        }

        cookiesTabBtn.setOnClickListener { renderCookiesTab() }
        passwordsTabBtn.setOnClickListener { renderPasswordsTab() }
        renderCookiesTab()

        dialog.setContentView(sheet)
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setGravity(Gravity.BOTTOM)
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, sheetHeight)
        }
        dialog.show()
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
        faviconExecutor.shutdownNow()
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
