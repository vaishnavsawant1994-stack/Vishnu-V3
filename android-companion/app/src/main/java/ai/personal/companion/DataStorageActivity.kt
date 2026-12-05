package ai.personal.companion

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.browser.customtabs.CustomTabsIntent
import androidx.appcompat.app.AppCompatActivity
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/** A truthful, local view of data currently held by this Android companion. */
class DataStorageActivity : AppCompatActivity() {
    companion object {
        internal fun secureRuntimeUrl(pairedBase: String?, configuredUrl: String?): String? {
            val origin = sequenceOf(pairedBase, configuredUrl)
                .mapNotNull { candidate ->
                    candidate?.trim()?.takeIf { it.isNotEmpty() }?.let {
                        runCatching { PairingPayloadParser.normalizeOrigin(it) }.getOrNull()
                    }
                }
                .firstOrNull() ?: return null
            return "$origin/iphone/#settings/storage"
        }
    }

    private lateinit var summary: TextView
    private lateinit var details: TextView
    private val dataPlane by lazy { MobileDataPlaneStore(applicationContext) }
    private val pairedBase by lazy {
        val key = MasterKey.Builder(this).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        val prefs = EncryptedSharedPreferences.create(
            this,
            "personal_ai_device",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        prefs.getString("vishnu_web_base", null) ?: prefs.getString("base", null)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(28, 32, 28, 32)
        }
        root.addView(TextView(this).apply {
            text = "Data & Storage"
            textSize = 24f
            contentDescription = "Data and storage overview"
        })
        root.addView(TextView(this).apply {
            text = "Local-first status for this Android companion. This view never displays progress contents, credentials, bearer tokens, or provider secrets."
            textSize = 14f
            setPadding(0, 10, 0, 16)
        })
        summary = TextView(this).apply { textSize = 17f; setPadding(0, 8, 0, 18) }
        details = TextView(this).apply { textSize = 14f; setPadding(0, 0, 0, 18) }
        val refresh = Button(this).apply {
            text = "Refresh local storage status"
            contentDescription = "Refresh local data and pending synchronization counts"
            setOnClickListener { render() }
        }
        val openVishnu = Button(this).apply {
            text = "Open Data & Storage settings"
            contentDescription = "Open the authenticated Vishnu Data and Storage settings"
            isEnabled = secureRuntimeUrl(pairedBase, MainActivity.PERSONAL_AI_CLOUD_URL) != null
            setOnClickListener { openSecureRuntime() }
        }
        val note = TextView(this).apply {
            text = "Manage global and per-data-type defaults in Vishnu's authenticated Data & Storage settings. Changing a default does not move existing data. This phone's progress store contains only the progress metadata needed for continuity and sync; raw file bytes and secrets are not stored here.\n\nSecure runtime link: ${if (openVishnu.isEnabled) "Available" else "Not configured on this installation"}."
            textSize = 13f
            setPadding(0, 18, 0, 12)
        }
        listOf(summary, details, refresh, note, openVishnu).forEach(root::addView)
        setContentView(ScrollView(this).apply {
            isFillViewport = true
            addView(root)
        })
        render()
    }

    private fun render() {
        val status = dataPlane.status()
        summary.text = "Local progress records: ${status.optLong("items")}\n" +
            "Removed records retained as tombstones: ${status.optLong("tombstones")}\n" +
            "Changes waiting to sync: ${status.optLong("pending_local_events")}"
        details.text = "Phone progress policy: Progress Only\n" +
            "Raw file bytes in progress store: ${if (status.optBoolean("raw_file_bytes_stored")) "Present" else "None"}\n" +
            "Credentials or secrets in progress store: ${if (status.optBoolean("secrets_stored")) "Present" else "None"}\n" +
            "Remote copy status: Not checked on this screen\n" +
            "Existing data is not moved when a future-data default changes."
        details.gravity = Gravity.START
    }

    private fun openSecureRuntime() {
        val url = secureRuntimeUrl(pairedBase, MainActivity.PERSONAL_AI_CLOUD_URL) ?: return
        val uri = Uri.parse(url)
        runCatching {
            CustomTabsIntent.Builder().build().launchUrl(this, uri)
        }.onFailure {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                .onFailure { android.widget.Toast.makeText(this, "No secure browser is available.", android.widget.Toast.LENGTH_LONG).show() }
        }
    }

    override fun onDestroy() {
        dataPlane.close()
        super.onDestroy()
    }
}
