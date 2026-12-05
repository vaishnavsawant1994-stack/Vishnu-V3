package ai.personal.companion

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/** Safe local detail for this Android companion; owner-wide trust changes stay in Vishnu. */
class TrustedDeviceDetailActivity : AppCompatActivity() {
    companion object {
        internal fun ownerDevicesUrl(pairedBase: String?): String? {
            val origin = pairedBase?.trim()?.takeIf(String::isNotEmpty)
                ?.let { runCatching { PairingPayloadParser.normalizeOrigin(it) }.getOrNull() }
                ?: return null
            return "$origin/web/#owner-controls/devices"
        }

        internal fun maskedDeviceId(deviceId: String?): String = when {
            deviceId.isNullOrBlank() -> "Not paired"
            deviceId.length <= 8 -> "••••"
            else -> "${deviceId.take(4)}…${deviceId.takeLast(4)}"
        }
    }

    private val prefs by lazy {
        val key = MasterKey.Builder(this).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        EncryptedSharedPreferences.create(
            this, "personal_ai_device", key,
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
                setPadding(0, dp(7), 0, dp(7))
            }

        val deviceId = prefs.getString("device", null)
        val base = prefs.getString("base", null)
        root.addView(label("Trusted device details", 24f, PersonalAITheme.ColorToken.text))
        root.addView(label("This page shows safe details stored on this phone. Device credentials are never displayed."))
        root.addView(label("Device", 18f, PersonalAITheme.ColorToken.text))
        root.addView(label("${android.os.Build.MODEL} · Android"))
        root.addView(label("Trust status: ${if (deviceId.isNullOrBlank()) "Not paired" else "Paired"}"))
        root.addView(label("Device reference: ${maskedDeviceId(deviceId)}"))
        root.addView(label("Vishnu server: ${safeOrigin(base) ?: "Not configured"}"))
        root.addView(label("The encrypted pairing credential stays in Android secure storage. Permissions and revocation are managed by Vishnu after normal owner sign-in."))

        val manage = Button(this).apply {
            text = "Open trusted-device controls"
            contentDescription = "Open Vishnu trusted-device controls in the secure browser"
            isEnabled = ownerDevicesUrl(base) != null
            setOnClickListener { ownerDevicesUrl(base)?.let(::openSecureUrl) }
        }
        root.addView(manage)
        root.addView(label(if (manage.isEnabled) "Owner sign-in is required to review permissions or revoke devices."
            else "Pair with an HTTPS Vishnu server to open owner-controlled device management."))
        val back = Button(this).apply {
            text = "Back to Vishnu companion"
            setOnClickListener { finish() }
        }
        root.addView(back)
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(root) })
    }

    private fun safeOrigin(raw: String?): String? = raw?.let {
        runCatching { PairingPayloadParser.normalizeOrigin(it, allowLocalHttp = true) }.getOrNull()
    }

    private fun openSecureUrl(url: String) {
        val colors = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(Color.rgb(3, 6, 13))
            .setNavigationBarColor(Color.rgb(3, 6, 13))
            .build()
        runCatching {
            CustomTabsIntent.Builder().setDefaultColorSchemeParams(colors).setShowTitle(false).build()
                .launchUrl(this, Uri.parse(url))
        }.onFailure {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                .onFailure {
                    android.widget.Toast.makeText(this, "No secure browser is available.", android.widget.Toast.LENGTH_LONG).show()
                }
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
