package com.shrey.nirmasmartattendance

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.mozilla.geckoview.Autocomplete
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class SecureLoginVault(private val appContext: Context) {

    @Volatile
    var isUnlockedForSession: Boolean = false
        private set

    private val prefs = appContext.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun hasSavedEntriesForDomain(domain: String): Boolean {
        val targetHost = normalizeHost(domain)
        if (targetHost.isEmpty()) return false
        val index = prefs.getStringSet(KEY_DOMAIN_INDEX, emptySet()).orEmpty()
        return index.any { savedHost ->
            targetHost == savedHost ||
                targetHost.endsWith(".$savedHost") ||
                savedHost.endsWith(".$targetHost")
        }
    }

    @Synchronized
    fun fetchForDomain(domain: String): List<Autocomplete.LoginEntry> {
        val targetHost = normalizeHost(domain)
        if (targetHost.isEmpty()) return emptyList()
        return loadAllInternal().filter { entry ->
            val entryHost = normalizeHost(entry.origin)
            entryHost.isNotEmpty() && (
                targetHost == entryHost ||
                    targetHost.endsWith(".$entryHost") ||
                    entryHost.endsWith(".$targetHost")
                )
        }
    }

    @Synchronized
    fun saveLogin(entry: Autocomplete.LoginEntry) {
        val list = loadAllInternal().toMutableList()
        val guid = entry.guid?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        val normalizedEntry = Autocomplete.LoginEntry.Builder()
            .guid(guid)
            .origin(entry.origin)
            .formActionOrigin(entry.formActionOrigin)
            .httpRealm(entry.httpRealm)
            .username(entry.username)
            .password(entry.password)
            .build()

        val existingIdx = list.indexOfFirst {
            (it.guid != null && it.guid == guid) ||
                (normalizeHost(it.origin) == normalizeHost(entry.origin) && it.username == entry.username)
        }
        if (existingIdx >= 0) {
            list[existingIdx] = normalizedEntry
        } else {
            list.add(normalizedEntry)
        }
        persistAllInternal(list)
    }

    @Synchronized
    fun peekPrimaryUsernameForDomain(domain: String): String? {
        val targetHost = normalizeHost(domain)
        if (targetHost.isEmpty()) return null
        val raw = prefs.getString(KEY_DOMAIN_USER_HINTS, null) ?: return null
        return try {
            val obj = JSONObject(raw)
            val keys = obj.keys()
            while (keys.hasNext()) {
                val savedHost = keys.next()
                if (targetHost == savedHost ||
                    targetHost.endsWith(".$savedHost") ||
                    savedHost.endsWith(".$targetHost")
                ) {
                    return obj.optString(savedHost).takeIf { it.isNotBlank() }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    @Synchronized
    fun getAllEntries(): List<Autocomplete.LoginEntry> = loadAllInternal()

    @Synchronized
    fun getKnownDomains(): Set<String> =
        prefs.getStringSet(KEY_DOMAIN_INDEX, emptySet()).orEmpty().toSet()

    @Synchronized
    fun getAutoLoginUsername(domain: String): String? {
        val targetHost = normalizeHost(domain)
        if (targetHost.isEmpty()) return null
        val raw = prefs.getString(KEY_AUTO_LOGIN_ACCOUNTS, null) ?: return null
        return try {
            val obj = JSONObject(raw)
            val keys = obj.keys()
            while (keys.hasNext()) {
                val savedHost = keys.next()
                if (targetHost == savedHost ||
                    targetHost.endsWith(".$savedHost") ||
                    savedHost.endsWith(".$targetHost")
                ) {
                    return obj.optString(savedHost).takeIf { it.isNotBlank() }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    @Synchronized
    fun isAutoLoginEnabled(origin: String, username: String): Boolean {
        val targetHost = normalizeHost(origin)
        if (targetHost.isEmpty() || username.isBlank()) return false
        return getAutoLoginUsername(targetHost) == username
    }

    @Synchronized
    fun setAutoLoginAccount(origin: String, username: String?) {
        val targetHost = normalizeHost(origin)
        if (targetHost.isEmpty()) return
        val raw = prefs.getString(KEY_AUTO_LOGIN_ACCOUNTS, null)
        val obj = try {
            if (!raw.isNullOrBlank()) JSONObject(raw) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }
        if (username.isNullOrBlank()) {
            obj.remove(targetHost)
        } else {
            obj.put(targetHost, username)
        }
        prefs.edit().putString(KEY_AUTO_LOGIN_ACCOUNTS, obj.toString()).apply()
    }

    @Synchronized
    fun deleteLogin(origin: String, username: String) {
        val targetHost = normalizeHost(origin)
        val filtered = loadAllInternal().filterNot {
            normalizeHost(it.origin) == targetHost && it.username == username
        }
        if (getAutoLoginUsername(targetHost) == username) {
            setAutoLoginAccount(targetHost, null)
        }
        persistAllInternal(filtered)
    }

    @Synchronized
    fun clearAll() {
        isUnlockedForSession = false
        prefs.edit()
            .remove(KEY_ENCRYPTED_BLOB)
            .remove(KEY_DOMAIN_INDEX)
            .remove(KEY_DOMAIN_USER_HINTS)
            .remove(KEY_AUTO_LOGIN_ACCOUNTS)
            .apply()
    }

    fun lockSession() {
        isUnlockedForSession = false
    }

    fun verifyUnlock(
        activity: Activity,
        reason: String,
        forceReauth: Boolean = false,
        onUnlocked: () -> Unit,
        onDenied: () -> Unit
    ) {
        if (isUnlockedForSession && !forceReauth) {
            onUnlocked()
            return
        }
        if (activity.isFinishing || activity.isDestroyed) {
            onDenied()
            return
        }

        val now = SystemClock.elapsedRealtime()
        if (!forceReauth && lastDeniedElapsedMs > 0L && (now - lastDeniedElapsedMs) < DENY_COOLDOWN_MS) {
            onDenied()
            return
        }

        synchronized(unlockLock) {
            pendingCallbacks.add(onUnlocked to onDenied)
            if (isUnlockInProgress) {
                return
            }
            isUnlockInProgress = true
        }

        val finishSuccess: () -> Unit = {
            isUnlockedForSession = true
            lastDeniedElapsedMs = 0L
            val callbacks = synchronized(unlockLock) {
                isUnlockInProgress = false
                pendingCallbacks.toList().also { pendingCallbacks.clear() }
            }
            callbacks.forEach { it.first() }
        }

        val finishDenied: () -> Unit = {
            lastDeniedElapsedMs = SystemClock.elapsedRealtime()
            val callbacks = synchronized(unlockLock) {
                isUnlockInProgress = false
                pendingCallbacks.toList().also { pendingCallbacks.clear() }
            }
            callbacks.forEach { it.second() }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val canUseBiometric = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bm = activity.getSystemService(BiometricManager::class.java)
                val res = bm?.canAuthenticate(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
                res == BiometricManager.BIOMETRIC_SUCCESS
            } else {
                true
            }

            if (canUseBiometric) {
                val builder = BiometricPrompt.Builder(activity)
                    .setTitle("Auto login")
                    .setSubtitle(reason)

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    builder.setAllowedAuthenticators(
                        BiometricManager.Authenticators.BIOMETRIC_WEAK or
                            BiometricManager.Authenticators.DEVICE_CREDENTIAL
                    )
                } else {
                    builder.setNegativeButton("Cancel", activity.mainExecutor) { _, _ ->
                        finishDenied()
                    }
                }

                val prompt = builder.build()
                prompt.authenticate(
                    CancellationSignal(),
                    activity.mainExecutor,
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
                            finishSuccess()
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                            finishDenied()
                        }

                        override fun onAuthenticationFailed() {
                            // Keep dialog open for retry
                        }
                    }
                )
                return
            }
        }

        val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        if (km != null && km.isDeviceSecure) {
            @Suppress("DEPRECATION")
            val intent = km.createConfirmDeviceCredentialIntent("Unlock Saved Passwords", reason)
            if (intent != null) {
                pendingUnlockSuccess = finishSuccess
                pendingUnlockDenied = finishDenied
                @Suppress("DEPRECATION")
                activity.startActivityForResult(intent, UNLOCK_CREDENTIAL_REQ)
                return
            }
        }

        // Device has no lock screen configured
        finishSuccess()
    }

    fun handleCredentialActivityResult(resultCode: Int) {
        val ok = pendingUnlockSuccess
        val fail = pendingUnlockDenied
        pendingUnlockSuccess = null
        pendingUnlockDenied = null
        if (resultCode == Activity.RESULT_OK) {
            ok?.invoke()
        } else {
            fail?.invoke()
        }
    }

    private fun loadAllInternal(): List<Autocomplete.LoginEntry> {
        val blob = prefs.getString(KEY_ENCRYPTED_BLOB, null) ?: return emptyList()
        return try {
            val parts = blob.split(":", limit = 2)
            if (parts.size != 2) return emptyList()
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateAesKey(), GCMParameterSpec(128, iv))
            val jsonStr = String(cipher.doFinal(ciphertext), Charsets.UTF_8)
            val arr = JSONArray(jsonStr)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val origin = o.optString("origin")
                    if (origin.isBlank()) continue
                    add(
                        Autocomplete.LoginEntry.Builder()
                            .guid(o.optString("guid").takeIf { it.isNotBlank() })
                            .origin(origin)
                            .formActionOrigin(o.optString("formActionOrigin").takeIf { it.isNotBlank() })
                            .httpRealm(o.optString("httpRealm").takeIf { it.isNotBlank() })
                            .username(o.optString("username"))
                            .password(o.optString("password"))
                            .build()
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun persistAllInternal(entries: List<Autocomplete.LoginEntry>) {
        val arr = JSONArray()
        val hosts = mutableSetOf<String>()
        val hints = JSONObject()
        for (e in entries) {
            val host = normalizeHost(e.origin)
            if (host.isNotEmpty()) {
                hosts.add(host)
                if (!hints.has(host) && e.username.isNotBlank()) {
                    hints.put(host, e.username)
                }
            }
            arr.put(
                JSONObject().apply {
                    put("guid", e.guid ?: "")
                    put("origin", e.origin)
                    put("formActionOrigin", e.formActionOrigin ?: "")
                    put("httpRealm", e.httpRealm ?: "")
                    put("username", e.username)
                    put("password", e.password)
                }
            )
        }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateAesKey())
        val ivB64 = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
        val encB64 = Base64.encodeToString(cipher.doFinal(arr.toString().toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
        prefs.edit()
            .putString(KEY_ENCRYPTED_BLOB, "$ivB64:$encB64")
            .putStringSet(KEY_DOMAIN_INDEX, hosts)
            .putString(KEY_DOMAIN_USER_HINTS, hints.toString())
            .apply()
    }

    private fun getOrCreateAesKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        kg.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return kg.generateKey()
    }

    private fun normalizeHost(originOrDomain: String?): String {
        val raw = originOrDomain?.trim()?.lowercase().orEmpty()
        if (raw.isEmpty()) return ""
        return if (raw.contains("://")) {
            runCatching { Uri.parse(raw).host?.lowercase().orEmpty() }.getOrDefault("")
        } else {
            raw.substringBefore("/").substringBefore(":")
        }
    }

    companion object {
        const val UNLOCK_CREDENTIAL_REQ = 1002
        private const val PREF_NAME = "nsa_vault_prefs"
        private const val KEY_ENCRYPTED_BLOB = "encrypted_logins_v1"
        private const val KEY_DOMAIN_INDEX = "saved_domains_v1"
        private const val KEY_DOMAIN_USER_HINTS = "saved_domain_user_hints_v1"
        private const val KEY_AUTO_LOGIN_ACCOUNTS = "auto_login_accounts_v1"
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "nsa_password_vault_key"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val DENY_COOLDOWN_MS = 20_000L

        private val unlockLock = Any()
        private var isUnlockInProgress = false
        private var lastDeniedElapsedMs = 0L
        private val pendingCallbacks = mutableListOf<Pair<() -> Unit, () -> Unit>>()

        private var pendingUnlockSuccess: (() -> Unit)? = null
        private var pendingUnlockDenied: (() -> Unit)? = null
    }
}
