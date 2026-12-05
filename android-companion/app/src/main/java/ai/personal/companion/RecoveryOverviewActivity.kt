package ai.personal.companion

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Android entry point for owner-visible recovery guidance and the existing restore flow. */
class RecoveryOverviewActivity : AppCompatActivity() {
    private lateinit var liveStatus: TextView
    private val http by lazy {
        OkHttpClient.Builder().callTimeout(15, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false).build()
    }

    companion object {
        internal fun secureRecoveryUrl(pairedBase: String?, configuredUrl: String?): String? {
            val origin = sequenceOf(pairedBase, configuredUrl)
                .mapNotNull { candidate ->
                    candidate?.trim()?.takeIf { it.isNotEmpty() }?.let {
                        runCatching { PairingPayloadParser.normalizeOrigin(it) }.getOrNull()
                    }
                }
                .firstOrNull() ?: return null
            return "$origin/web/#owner-controls/recovery"
        }
    }

    private val prefs by lazy {
        val key = MasterKey.Builder(this).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        EncryptedSharedPreferences.create(
            this,
            "personal_ai_device",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(30), dp(24), dp(36))
            setBackgroundColor(PersonalAITheme.ColorToken.background)
        }
        fun label(text: String, size: Float = 14f, color: Int = PersonalAITheme.ColorToken.secondaryText) =
            TextView(this).apply {
                this.text = text
                textSize = size
                setTextColor(color)
                setPadding(0, dp(6), 0, dp(6))
            }
        root.addView(label("Recovery overview", 24f, PersonalAITheme.ColorToken.text))
        root.addView(label("Owner access and saved data use separate recovery methods. Review each before you need it."))

        root.addView(label("Recover owner access", 18f, PersonalAITheme.ColorToken.text))
        root.addView(label("One-time recovery codes can restore owner access. They do not restore encrypted backup data or revoke a lost device. Codes are never displayed on this screen."))

        root.addView(label("Recover saved data", 18f, PersonalAITheme.ColorToken.text))
        root.addView(label("Encrypted backups must pass integrity verification before you rely on them. Portable recovery uses a separate encrypted .vdr package and .key file. Restore is scheduled for a fresh runtime; it does not overwrite an active Vishnu installation."))

        root.addView(label("If this phone is lost", 18f, PersonalAITheme.ColorToken.text))
        root.addView(label("Use Vishnu’s trusted-device controls to revoke a lost device. Recovery codes alone do not revoke its sessions."))

        root.addView(label("Encrypted backup status", 18f, PersonalAITheme.ColorToken.text))
        liveStatus = label("Live status is available to a native session explicitly authorized to view backups.")
            .apply { contentDescription = "Encrypted backup status" }
        root.addView(liveStatus)
        root.addView(Button(this).apply {
            text = "Refresh native backup status"
            contentDescription = "Refresh read-only encrypted backup status"
            setOnClickListener { refreshNativeStatus() }
        })

        val recoveryUrl = secureRecoveryUrl(prefs.getString("base", null), MainActivity.PERSONAL_AI_CLOUD_URL)
        val openStatus = Button(this).apply {
            text = "Open secure Recovery & backup status"
            contentDescription = "Open authenticated Vishnu recovery and backup status"
            isEnabled = recoveryUrl != null
            setOnClickListener { recoveryUrl?.let(::openSecureUrl) }
        }
        root.addView(openStatus)
        root.addView(label(
            if (recoveryUrl == null) "Pair this app with an HTTPS Vishnu runtime to review live recovery-code and backup status."
            else "Live status requires your normal owner sign-in in the secure browser.",
        ))

        val restore = Button(this).apply {
            text = "Open portable restore for a fresh runtime"
            contentDescription = "Open the portable encrypted recovery flow for a fresh Vishnu runtime"
            setOnClickListener { startActivity(Intent(this@RecoveryOverviewActivity, PortableRecoveryActivity::class.java)) }
        }
        root.addView(restore)
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(root) })
        refreshNativeStatus()
    }

    private fun refreshNativeStatus() {
        val token = prefs.getString("native_access_token", null)
        val expires = prefs.getLong("native_expires_at", 0L)
        val scopes = runCatching { JSONArray(prefs.getString("native_scopes", "[]") ?: "[]") }.getOrNull()
        val hasScope = scopes != null && (0 until scopes.length()).any { scopes.optString(it) == "backup:read" }
        if (token.isNullOrBlank() || expires <= System.currentTimeMillis() || !hasScope) {
            liveStatus.text = "Authorize the native app with the separate ‘View encrypted backup status’ permission to load this read-only summary. Browser recovery status remains available below."
            return
        }
        val origin = sequenceOf(prefs.getString("base", null), MainActivity.PERSONAL_AI_CLOUD_URL)
            .mapNotNull { candidate -> candidate?.trim()?.takeIf { it.isNotEmpty() }?.let {
                runCatching { PairingPayloadParser.normalizeOrigin(it) }.getOrNull()
            } }.firstOrNull()
        if (origin == null) {
            liveStatus.text = "Pair this app with an HTTPS Vishnu runtime to load backup status."
            return
        }
        liveStatus.text = "Loading encrypted backup status…"
        val request = Request.Builder().url("$origin/iphone/api/native/recovery/status")
            .header("Authorization", "Bearer $token").header("Accept", "application/json").get().build()
        http.newCall(request).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                runOnUiThread { liveStatus.text = "Backup status could not be loaded. Check the secure connection and retry." }
            }

            override fun onResponse(call: Call, response: Response) {
                response.use {
                    val source = it.body?.source()
                    val result = try {
                        if (source == null) throw IOException("Missing response body")
                        source.request((64 * 1024 + 1).toLong())
                        if (source.buffer.size > 64 * 1024) throw IOException("Response too large")
                        org.json.JSONObject(source.readUtf8())
                    } catch (_: Exception) {
                        runOnUiThread { liveStatus.text = "Vishnu returned an invalid backup status. Retry from the secure browser below." }
                        return
                    }
                    if (!it.isSuccessful) {
                        val message = if (it.code == 403) "This session lacks the separate backup:read permission. Authorize it in Manage Universal Capabilities, then retry."
                            else "Backup status could not be loaded (${it.code}). Retry from the secure browser below."
                        runOnUiThread { liveStatus.text = message }
                        return
                    }
                    val backups = result.optJSONArray("backups") ?: JSONArray()
                    val lines = (0 until backups.length()).take(10).map { index ->
                        val backup = backups.optJSONObject(index) ?: return@map "Backup status unavailable"
                        val size = backup.optLong("size_bytes", 0L).coerceAtLeast(0L)
                        "• ${backup.optString("created_at", "Date unavailable")} · ${android.text.format.Formatter.formatShortFileSize(this@RecoveryOverviewActivity, size)} · ${backup.optString("status", "unknown")}"
                    }
                    val restore = result.optJSONObject("restore_status")?.optString("status")
                    val summary = if (result.optBoolean("available")) {
                        "${result.optInt("backup_count")} encrypted backup(s) · ${android.text.format.Formatter.formatShortFileSize(this@RecoveryOverviewActivity, result.optLong("total_size_bytes", 0L).coerceAtLeast(0L))}" +
                            (if (lines.isEmpty()) "\nNo saved backups." else "\n" + lines.joinToString("\n")) +
                            (if (restore.isNullOrBlank() || restore == "null") "" else "\nRestore status: $restore")
                    } else "Encrypted backup storage is unavailable on this Vishnu runtime."
                    runOnUiThread { liveStatus.text = summary }
                }
            }
        })
    }

    private fun openSecureUrl(url: String) {
        val colors = androidx.browser.customtabs.CustomTabColorSchemeParams.Builder()
            .setToolbarColor(Color.rgb(3, 6, 13))
            .setNavigationBarColor(Color.rgb(3, 6, 13))
            .build()
        val uri = Uri.parse(url)
        runCatching {
            CustomTabsIntent.Builder().setDefaultColorSchemeParams(colors).setShowTitle(false).build()
                .launchUrl(this, uri)
        }.onFailure {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                .onFailure {
                    android.widget.Toast.makeText(this, "No secure browser is available.", android.widget.Toast.LENGTH_LONG).show()
                }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
