package ai.personal.companion

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.content.IntentFilter
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import android.content.ClipboardManager
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView
import android.widget.Spinner
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SmokeInstrumentedTest {
    @Test
    fun openVishnuButtonLaunchesTheSavedHttpsRuntimeInTheSecureBrowser() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        val prefs = EncryptedSharedPreferences.create(
            context,
            "personal_ai_device",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        val previousBase = prefs.getString("base", null)
        val previousWebBase = prefs.getString("vishnu_web_base", null)
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val browserFilter = IntentFilter(Intent.ACTION_VIEW).apply { addDataScheme("https") }
        val browserLaunch = instrumentation.addMonitor(
            browserFilter,
            Instrumentation.ActivityResult(Activity.RESULT_OK, Intent()),
            true,
        )
        try {
            prefs.edit()
                .putString("base", "https://device-pair.vishnu.example")
                .putString("vishnu_web_base", "https://paired.vishnu.example/ignored/path")
                .commit()
            assertEquals(
                "https://paired.vishnu.example/web/",
                VishnuWebRuntime.homeUrl(null, prefs.getString("vishnu_web_base", null)),
            )
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    val open = findButton(activity.window.decorView, "Open Vishnu")
                    assertNotNull("Android Home must expose Open Vishnu", open)
                    open!!.performClick()
                    assertFalse(
                        "The saved HTTPS runtime must reach the browser handoff, not the missing-runtime message",
                        containsText(activity.window.decorView, "Connect this device to a Vishnu HTTPS runtime"),
                    )
                }
                instrumentation.waitForIdleSync()
                assertEquals("Open Vishnu must launch one browser action", 1, browserLaunch.hits)
                assertEquals(
                    "https://paired.vishnu.example/web/",
                    VishnuWebRuntime.homeUrl(null, "https://paired.vishnu.example/ignored/path"),
                )
            }
        } finally {
            instrumentation.removeMonitor(browserLaunch)
            if (previousBase == null) prefs.edit().remove("base").commit()
            else prefs.edit().putString("base", previousBase).commit()
            if (previousWebBase == null) prefs.edit().remove("vishnu_web_base").commit()
            else prefs.edit().putString("vishnu_web_base", previousWebBase).commit()
        }
    }

    @Test
    fun authenticatedPwaEntryUsesConfiguredOrPairedHttpsRuntimeAndRejectsInsecureHosts() {
        assertEquals(
            "https://cloud.vishnu.example/web/",
            VishnuWebRuntime.homeUrl("https://cloud.vishnu.example/path", "https://paired.vishnu.example"),
        )
        assertEquals(
            "https://paired.vishnu.example/web/",
            VishnuWebRuntime.homeUrl("", "https://paired.vishnu.example/ignored/path"),
        )
        assertNull(VishnuWebRuntime.homeUrl(null, "http://vishnu.example"))
        assertNull(VishnuWebRuntime.homeUrl(null, "https://owner:secret@vishnu.example"))
    }

    @Test
    fun resumedFirstRunLetsOwnerCopyRecoveryCodesAndConfirmsPrivateStorageGuidance() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        val prefs = EncryptedSharedPreferences.create(
            context,
            "personal_ai_device",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        val previous = prefs.getString("pending_recovery_codes", null)
        val codes = listOf("SAFE-CODE-1", "SAFE-CODE-2", "SAFE-CODE-3", "SAFE-CODE-4")
        prefs.edit().putString("pending_recovery_codes", org.json.JSONArray(codes).toString()).commit()
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        try {
            ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    val copy = findButton(activity.window.decorView, "Copy All Codes")
                    assertNotNull("The resumed recovery step must provide an explicit copy action", copy)
                    assertTrue(copy!!.isShown)
                    copy.performClick()
                    val activityClipboard = activity.getSystemService(ClipboardManager::class.java)
                    if (activity.hasWindowFocus()) {
                        assertEquals(codes.joinToString("\n"), activityClipboard.primaryClip?.getItemAt(0)?.text?.toString())
                    } else {
                        // Android blocks clipboard reads when this headless emulator has no focused app window.
                        assertTrue(containsText(activity.window.decorView, "Codes copied. Keep your clipboard private"))
                    }
                    assertTrue(containsText(activity.window.decorView, "Codes copied. Keep your clipboard private"))
                    assertTrue(containsText(activity.window.decorView, "Save these one-time codes somewhere outside this phone"))
                }
            }
        } finally {
            if (previous == null) prefs.edit().remove("pending_recovery_codes").commit()
            else prefs.edit().putString("pending_recovery_codes", previous).commit()
            clipboard.clearPrimaryClip()
        }
    }

    @Test
    fun welcomeExposesEncryptedRecoveryAndOpensGuidedRestore() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val monitor = instrumentation.addMonitor(PortableRecoveryActivity::class.java.name, null, false)
        ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val recovery = findButton(activity.window.decorView, "Restore from encrypted recovery package")
                assertNotNull("Welcome must expose portable recovery", recovery)
                recovery!!.performClick()
            }
            val opened = instrumentation.waitForMonitorWithTimeout(monitor, 3_000)
            assertNotNull("Portable recovery must open from the welcome screen", opened)
            opened?.let { recoveryActivity ->
                assertTrue(containsText(recoveryActivity.window.decorView, "Restore Vishnu from a recovery package"))
                assertTrue(hasText(recoveryActivity.window.decorView, "Choose .vdr recovery package"))
                assertTrue(hasText(recoveryActivity.window.decorView, "Choose encrypted recovery-key file"))
                assertTrue(hasText(recoveryActivity.window.decorView, "Validate and schedule restore"))
                assertTrue(containsText(recoveryActivity.window.decorView, "fresh owner security"))
                assertFalse("New owner security must not be marked complete before restore",
                    containsText(recoveryActivity.window.decorView, "Restore complete."))
                recoveryActivity.finish()
            }
        }
        instrumentation.removeMonitor(monitor)
    }

    @Test
    fun mainActivityOpensRecoveryOverviewAndExistingPortableRestoreFlow() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val monitor = instrumentation.addMonitor(RecoveryOverviewActivity::class.java.name, null, false)
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val recovery = findButton(activity.window.decorView, "Recovery & backups")
                assertNotNull("The Android companion must expose recovery from its main screen", recovery)
                recovery!!.performClick()
            }
            val opened = instrumentation.waitForMonitorWithTimeout(monitor, 3_000)
            assertNotNull("Recovery overview must open", opened)
            opened?.let { recovery ->
                val root = recovery.window.decorView
                assertTrue(containsText(root, "Recover owner access"))
                assertTrue(containsText(root, "Recover saved data"))
                assertTrue(containsText(root, "If this phone is lost"))
                assertTrue(containsText(root, "Codes are never displayed on this screen"))
                assertTrue(containsText(root, "Encrypted backup status"))
                assertNotNull(findButton(root, "Refresh native backup status"))
                assertTrue(containsText(root, "View encrypted backup status"))
                assertFalse(containsText(root, "Create backup"))
                assertFalse(containsText(root, "Delete backup"))
                assertNotNull(findButton(root, "Open secure Recovery & backup status"))
                val portable = findButton(root, "Open portable restore for a fresh runtime")
                assertNotNull(portable)
                val restoreMonitor = instrumentation.addMonitor(PortableRecoveryActivity::class.java.name, null, false)
                portable!!.performClick()
                val restore = instrumentation.waitForMonitorWithTimeout(restoreMonitor, 3_000)
                assertNotNull("The overview must open the existing portable restore flow", restore)
                restore?.finish()
                instrumentation.removeMonitor(restoreMonitor)
                recovery.finish()
            }
        }
        instrumentation.removeMonitor(monitor)
    }

    @Test
    fun recoveryOverviewLinksOnlyToHttpsRuntimeOwnerPage() {
        assertEquals(
            "https://vishnu.example:8443/web/#owner-controls/recovery",
            RecoveryOverviewActivity.secureRecoveryUrl("https://vishnu.example:8443/custom/path", null),
        )
        assertNull(RecoveryOverviewActivity.secureRecoveryUrl("http://vishnu.example", null))
        assertNull(RecoveryOverviewActivity.secureRecoveryUrl("https://user:pass@vishnu.example", null))
    }

    @Test
    fun trustedDeviceDetailsShowsSafeLocalMetadataAndLinksToOwnerControls() {
        assertEquals("https://vishnu.example:8443/web/#owner-controls/devices",
            TrustedDeviceDetailActivity.ownerDevicesUrl("https://vishnu.example:8443/custom/path"))
        assertNull(TrustedDeviceDetailActivity.ownerDevicesUrl("http://vishnu.example"))
        assertNull(TrustedDeviceDetailActivity.ownerDevicesUrl("https://user:pass@vishnu.example"))
        assertEquals("abcd…wxyz", TrustedDeviceDetailActivity.maskedDeviceId("abcd1234wxyz"))

        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        val prefs = EncryptedSharedPreferences.create(
            context, "personal_ai_device", key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        val previousDevice = prefs.getString("device", null)
        val previousBase = prefs.getString("base", null)
        val previousBearer = prefs.getString("bearer", null)
        prefs.edit().putString("device", "abcd1234wxyz").putString("base", "https://vishnu.example")
            .putString("bearer", "never-render-this-secret").commit()
        try {
            val monitor = instrumentation.addMonitor(TrustedDeviceDetailActivity::class.java.name, null, false)
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    val button = findButton(activity.window.decorView, "Trusted device details")
                    assertNotNull("The Android companion must expose trusted device details", button)
                    button!!.performClick()
                }
                val opened = instrumentation.waitForMonitorWithTimeout(monitor, 3_000)
                assertNotNull("Trusted device details should open from the companion home", opened)
                opened?.let { detail ->
                    assertTrue(containsText(detail.window.decorView, "Trust status: Paired"))
                    assertTrue(containsText(detail.window.decorView, "abcd…wxyz"))
                    assertFalse(containsText(detail.window.decorView, "never-render-this-secret"))
                    assertNotNull(findButton(detail.window.decorView, "Open trusted-device controls"))
                    detail.finish()
                }
            }
            instrumentation.removeMonitor(monitor)
        } finally {
            prefs.edit().apply {
                if (previousDevice == null) remove("device") else putString("device", previousDevice)
                if (previousBase == null) remove("base") else putString("base", previousBase)
                if (previousBearer == null) remove("bearer") else putString("bearer", previousBearer)
            }.commit()
        }
    }

    @Test
    fun portableRecoveryRequiresHttpsAndBothRecoveryFilesBeforeNetworkAccess() {
        ActivityScenario.launch(PortableRecoveryActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val base = findField(activity.window.decorView, "Fresh Vishnu runtime URL (https://…)")
                val schedule = findButton(activity.window.decorView, "Validate and schedule restore")
                assertNotNull(base)
                assertNotNull(schedule)
                base!!.setText("http://recovery.example.test")
                schedule!!.performClick()
                assertTrue(containsText(activity.window.decorView, "Portable recovery requires a valid HTTPS Vishnu runtime URL."))

                base.setText("https://recovery.example.test")
                schedule.performClick()
                assertTrue(containsText(activity.window.decorView,
                    "Enter the setup code and recovery passphrase, and choose both recovery files."))
            }
        }
    }

    @Test
    fun welcomeExposesDataStorageAndDashboardShowsLocalBoundaries() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        context.deleteDatabase("vishnu-data-plane.db")
        val store = MobileDataPlaneStore(context)
        store.putLocalProgress(
            "project:test", "project",
            JSONObject().put("project_id", "test").put("project_name", "Hidden sample content")
        )
        store.close()
        val monitor = instrumentation.addMonitor(DataStorageActivity::class.java.name, null, false)
        ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val button = findButton(activity.window.decorView, "Data & storage")
                assertNotNull("The welcome screen must expose Data & Storage", button)
                button!!.performClick()
            }
            val opened = instrumentation.waitForMonitorWithTimeout(monitor, 3_000)
            assertNotNull("Data & Storage must open from the welcome screen", opened)
            opened?.let { dataActivity ->
                assertTrue(containsText(dataActivity.window.decorView, "Local progress records: 1"))
                assertTrue(containsText(dataActivity.window.decorView, "Changes waiting to sync: 1"))
                assertTrue(containsText(dataActivity.window.decorView, "Raw file bytes in progress store: None"))
                assertTrue(containsText(dataActivity.window.decorView, "Credentials or secrets in progress store: None"))
                assertFalse(containsText(dataActivity.window.decorView, "Hidden sample content"))
                dataActivity.finish()
            }
        }
        instrumentation.removeMonitor(monitor)
        context.deleteDatabase("vishnu-data-plane.db")
    }

    @Test
    fun dataStorageSecureRuntimeLinkRequiresConfiguredHttpsOrigin() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        val prefs = EncryptedSharedPreferences.create(
            context,
            "personal_ai_device",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        val previousBase = prefs.getString("base", null)
        prefs.edit().remove("base").commit()
        try {
            assertEquals(
                "https://vishnu.example.test/iphone/#settings/storage",
                DataStorageActivity.secureRuntimeUrl("https://vishnu.example.test/", null),
            )
            assertNull(DataStorageActivity.secureRuntimeUrl("http://vishnu.example.test", null))
            assertNull(DataStorageActivity.secureRuntimeUrl("https://owner:secret@vishnu.example.test", null))
            ActivityScenario.launch(DataStorageActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    val button = findButton(activity.window.decorView, "Open Data & Storage settings")
                    assertNotNull("Data & Storage must expose its runtime handoff", button)
                    assertFalse("The handoff must stay disabled when no HTTPS runtime is configured", button!!.isEnabled)
                    assertTrue(containsText(activity.window.decorView, "Not configured on this installation"))
                }
            }
        } finally {
            prefs.edit().putString("base", previousBase).commit()
        }
    }

    @Test
    fun welcomeExposesSensoriumPrivacyAndNavigationOpensDashboard() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val monitor = instrumentation.addMonitor(SensoriumPrivacyActivity::class.java.name, null, false)
        ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val privacy = findButton(activity.window.decorView, "Sensorium privacy & permissions")
                assertNotNull("The launcher must expose the local privacy and permission screen", privacy)
                privacy!!.performClick()
            }
            val opened = instrumentation.waitForMonitorWithTimeout(monitor, 3_000)
            assertNotNull("The privacy control must open the Sensorium dashboard", opened)
            opened?.finish()
        }
        instrumentation.removeMonitor(monitor)
    }

    @Test
    fun sensoriumPrivacyDashboardShowsOffStateAndStopAllRevokesSessions() {
        SensoriumSessionRegistry.stopAll()
        SensoriumSessionRegistry.grant("motion", "test:motion", reason = "Instrumented test")
        ActivityScenario.launch(SensoriumPrivacyActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertTrue(hasText(activity.window.decorView, "Sensorium Privacy"))
                assertTrue(containsText(activity.window.decorView, "MOTION · SESSION"))
                assertTrue(hasText(activity.window.decorView, "Recent local sensor audit"))
                val stopMotion = findButton(activity.window.decorView, "Stop MOTION")
                assertNotNull("The dashboard must expose an individual stop action", stopMotion)
                stopMotion!!.performClick()
                assertTrue("Individual stop must revoke the selected session",
                    SensoriumSessionRegistry.active().isEmpty())
                SensoriumSessionRegistry.grant("motion", "test:motion", reason = "Instrumented test")
                SensoriumSessionRegistry.grant("location", "test:location", reason = "Instrumented test")
                val stop = findButton(activity.window.decorView, "STOP ALL SENSING")
                assertNotNull("The dashboard must expose its emergency stop", stop)
                stop!!.performClick()
                assertTrue("Stop All must revoke every local session", SensoriumSessionRegistry.active().isEmpty())
            }
        }
    }

    @Test
    fun nativeWelcomeOffersCreateJoinAndRestoreChoices() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertTrue(hasText(activity.window.decorView, "Welcome to Vishnu"))
                assertTrue(hasText(activity.window.decorView, "Create my Vishnu"))
                assertTrue(hasText(activity.window.decorView, "I already have Vishnu"))
                assertTrue(hasText(activity.window.decorView, "Restore Vishnu"))
                val create = findButton(activity.window.decorView, "Create my Vishnu")
                assertNotNull("Create must have a real click action", create)
                create!!.performClick()
                assertTrue("The new creation route starts at owner identity",
                    hasText(activity.window.decorView, "What should Vishnu call you?"))
                val firstName = findField(activity.window.decorView, "First name")
                assertNotNull("First-name input is required", firstName)
                firstName!!.setText("Test Owner")
                val continueButton = findButton(activity.window.decorView, "Continue →")
                assertNotNull("Identity must lead to security", continueButton)
                continueButton!!.performClick()
                assertTrue("Security appears after completing identity",
                    hasText(activity.window.decorView, "Secure Your Vishnu"))
                assertTrue("The runtime setup code is on the security page",
                    hasText(activity.window.decorView, "One-time runtime setup code"))
            }
        }
    }

    @Test
    fun nativeFirstRunShowsAndSummarizesDataPlacementChoices() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
        val prefs = EncryptedSharedPreferences.create(
            context,
            "personal_ai_device",
            key,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        prefs.edit().putString("pending_recovery_codes", """["A","B","C","D"]""").commit()
        try {
            ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
                scenario.onActivity { activity ->
                    val root = activity.window.decorView
                    assertTrue("Data placement must be visible during first-device setup",
                        hasText(root, "Where should Vishnu keep your data?"))
                    assertTrue(containsText(root, "Owner: Owner name pending"))
                    assertTrue(containsText(root, "Recovery codes: Not yet confirmed"))
                    assertFalse("Finish stays disabled until recovery confirmation",
                        findButton(root, "Create my Vishnu →")!!.isEnabled)
                    val choice = findSpinner(root)
                    assertNotNull("The owner must be able to choose a data policy", choice)
                    assertTrue(choice!!.isShown)
                    assertEquals("Progress Only is the shared recommended default", 1, choice.selectedItemPosition)
                    val choices = findSpinners(root)
                    assertEquals("Data, privacy and autonomy controls must all be visible", 3, choices.size)
                    assertEquals("Local only", choices[1].selectedItem)
                    assertEquals("Ask before actions — Recommended", choices[2].selectedItem)
                }
                scenario.onActivity { activity -> findSpinner(activity.window.decorView)!!.setSelection(0) }
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                scenario.onActivity { activity ->
                    assertTrue(containsText(activity.window.decorView, "Keep data only on the primary device running the selected Vishnu runtime."))
                }
                scenario.onActivity { activity -> findSpinner(activity.window.decorView)!!.setSelection(2) }
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                scenario.onActivity { activity ->
                    val root = activity.window.decorView
                    assertTrue(containsText(root, "Data placement: Sync Everywhere"))
                    assertTrue(containsText(root, "Changing this default never moves existing data."))
                }
                scenario.onActivity { activity ->
                    val choices = findSpinners(activity.window.decorView)
                    choices[1].setSelection(1)
                    choices[2].setSelection(1)
                }
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                scenario.onActivity { activity ->
                    assertTrue(containsText(activity.window.decorView, "Privacy: Local preferred"))
                    assertTrue(containsText(activity.window.decorView, "Autonomy: Suggest actions"))
                }
                scenario.onActivity { activity ->
                    val recovery = findCheckBox(activity.window.decorView)
                    assertNotNull("Recovery acknowledgement must be part of the final review", recovery)
                    recovery!!.performClick()
                    assertTrue(containsText(activity.window.decorView, "Recovery codes: Saved and confirmed"))
                    assertTrue("Setup cannot finish until recovery is confirmed",
                        findButton(activity.window.decorView, "Create my Vishnu →")!!.isEnabled)
                }
                scenario.onActivity { activity -> findSpinner(activity.window.decorView)!!.setSelection(3) }
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                scenario.onActivity { activity ->
                    assertTrue(containsText(activity.window.decorView, "Data placement: On Demand"))
                    assertTrue(containsText(activity.window.decorView, "No automatic copies are made."))
                }
            }
        } finally {
            prefs.edit().remove("pending_recovery_codes").commit()
        }
    }
    @Test
    fun nativeJoinAndRestoreNavigationRequiresExplicitActions() {
        ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val root = activity.window.decorView
                findButton(root, "I already have Vishnu")!!.performClick()
                assertTrue("QR pairing must be reachable", findButton(root, "Scan Vishnu QR")!!.isShown)
                assertTrue("Native join does not silently create owner trust",
                    !findButton(root, "Connect this device")!!.isShown)
                findButton(root, "Advanced manual fallback")!!.performClick()
                assertTrue("Explicit fallback exposes the secure endpoint",
                    findField(root, "https://your-vishnu.example.com")!!.isShown)
                assertTrue(findButton(root, "Connect this device")!!.isShown)
                findButton(root, "Back to Welcome")!!.performClick()
                assertTrue(findButton(root, "Create my Vishnu")!!.isShown)
                findButton(root, "Restore Vishnu")!!.performClick()
                assertTrue("Recovery credentials must be entered before any restore",
                    findField(root, "One-time recovery code")!!.isShown)
                assertTrue(findButton(root, "Restore Vishnu on this phone")!!.isShown)
                findButton(root, "Back to Welcome")!!.performClick()
                assertTrue(findButton(root, "I already have Vishnu")!!.isShown)
            }
        }
    }

    private fun hasText(view: View, expected: String): Boolean =
        view is TextView && view.text.toString() == expected ||
            view is EditText && view.hint.toString() == expected ||
            view is ViewGroup && (0 until view.childCount).any { hasText(view.getChildAt(it), expected) }

    private fun containsText(view: View, expected: String): Boolean =
        view is TextView && view.text.toString().contains(expected) ||
            view is ViewGroup && (0 until view.childCount).any { containsText(view.getChildAt(it), expected) }
    private fun findField(view: View, expectedHint: String): EditText? {
        if (view is EditText && view.hint?.toString() == expectedHint) return view
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                findField(view.getChildAt(index), expectedHint)?.let { return it }
            }
        }
        return null
    }

    private fun findCheckBox(view: View): CheckBox? {
        if (view is CheckBox) return view
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                findCheckBox(view.getChildAt(index))?.let { return it }
            }
        }
        return null
    }
    private fun findSpinner(view: View): Spinner? {
        if (view is Spinner) return view
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                findSpinner(view.getChildAt(index))?.let { return it }
            }
        }
        return null
    }
    private fun findSpinners(view: View): List<Spinner> {
        val found = mutableListOf<Spinner>()
        fun visit(node: View) {
            if (node is Spinner) found += node
            if (node is ViewGroup) for (index in 0 until node.childCount) visit(node.getChildAt(index))
        }
        visit(view)
        return found
    }
    private fun findButton(view: View, expected: String): Button? {
        if (view is Button && view.text.toString() == expected) return view
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) findButton(view.getChildAt(index), expected)?.let { return it }
        }
        return null
    }

    @Test
    fun appContextAndOnboardingActivitiesExist() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals("ai.personal.companion", context.packageName)
        assertNotNull(Class.forName("ai.personal.companion.DeviceCommandService"))
        assertNotNull(Class.forName("ai.personal.companion.ConnectActivity"))
        assertNotNull(Class.forName("ai.personal.companion.MainActivity"))
        assertNotNull(Class.forName("ai.personal.companion.VishnuDiscovery"))
        assertNotNull(Class.forName("ai.personal.companion.PinnedTls"))
        assertNotNull(Class.forName("ai.personal.companion.MobileDataPlaneStore"))
    }

    @Test
    fun pairingQrParsesAndNormalizesOrigin() {
        val token = "a".repeat(32)
        val raw = "vishnu://pair?v=1&base=https%3A%2F%2Fvishnu.example.test%2Fignored&token=$token&code=123456&expires=9999999999"
        val payload = PairingPayloadParser.parse(raw, nowMillis = 100_000)
        assertEquals(1, payload.version)
        assertEquals("https://vishnu.example.test", payload.baseUrl)
        assertEquals(token, payload.token)
        assertEquals("123456", payload.code)
    }

    @Test
    fun zeroConfigPairingQrCarriesServiceAndTlsPinWithoutAddress() {
        val token = "b".repeat(32)
        val service = "0123456789abcdef0123456789abcdef"
        val pin = "ab".repeat(32)
        val raw = "vishnu://pair?v=2&service=$service&fp=$pin&token=$token&code=654321&expires=9999999999&fallback=https%3A%2F%2Frelay.example.test"
        val payload = PairingPayloadParser.parse(raw, nowMillis = 100_000)
        assertTrue(payload.zeroConfig)
        assertNull(payload.baseUrl)
        assertEquals(service, payload.serviceId)
        assertEquals(pin, payload.certSha256)
        assertEquals("https://relay.example.test", payload.fallbackUrl)
        assertEquals(pin, PinnedTls.normalizeFingerprint(pin.uppercase()))
    }

    @Test
    fun pairingQrRejectsExpiredOfferRemoteHttpAndBadPin() {
        val token = "a".repeat(32)
        val expired = "vishnu://pair?v=1&base=https%3A%2F%2Fvishnu.example.test&token=$token&code=123456&expires=100"
        assertThrows(IllegalArgumentException::class.java) {
            PairingPayloadParser.parse(expired, nowMillis = 101_000)
        }
        assertThrows(IllegalArgumentException::class.java) {
            PairingPayloadParser.normalizeOrigin("http://vishnu.example.test")
        }
        val badPin = "vishnu://pair?v=2&service=0123456789abcdef&fp=bad&token=$token&code=123456&expires=9999999999"
        assertThrows(IllegalArgumentException::class.java) {
            PairingPayloadParser.parse(badPin, nowMillis = 100_000)
        }
        assertEquals(
            "http://localhost:8766",
            PairingPayloadParser.normalizeOrigin("http://localhost:8766/path", allowLocalHttp = true),
        )
    }

    @Test
    fun mobileDataPlaneStoresOnlyAllowedProgressFields() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.deleteDatabase("vishnu-data-plane.db")
        val store = MobileDataPlaneStore(context)
        try {
            val result = store.putProgress(
                "project:android-test",
                "project",
                1,
                JSONObject()
                    .put("project_name", "Rudra")
                    .put("status", "active")
                    .put("next_step", "Finish homepage")
                    .put("private_detail", "must not replicate"),
            )
            assertTrue(result.getBoolean("applied"))
            val payload = result.getJSONObject("payload")
            assertEquals("Rudra", payload.getString("project_name"))
            assertEquals("Finish homepage", payload.getString("next_step"))
            assertFalse(payload.has("private_detail"))
            val status = store.status()
            assertFalse(status.getBoolean("raw_file_bytes_stored"))
            assertFalse(status.getBoolean("secrets_stored"))
            assertEquals(0, status.getLong("pending_local_events"))
        } finally {
            store.close()
            context.deleteDatabase("vishnu-data-plane.db")
        }
    }

    @Test
    fun mobileDataPlaneRejectsSecretsRawBytesStaleAndDivergentVersions() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.deleteDatabase("vishnu-data-plane.db")
        val store = MobileDataPlaneStore(context)
        try {
            assertThrows(IllegalArgumentException::class.java) {
                store.putProgress(
                    "project:secret-test",
                    "project",
                    1,
                    JSONObject().put("status", "active").put("api_key", "secret"),
                )
            }
            assertThrows(IllegalArgumentException::class.java) {
                store.putProgress(
                    "project:raw-test",
                    "project",
                    1,
                    JSONObject().put("status", "active").put("file_bytes", "raw"),
                )
            }
            store.putProgress(
                "project:conflict-test",
                "project",
                3,
                JSONObject().put("status", "new"),
            )
            val stale = store.putProgress(
                "project:conflict-test",
                "project",
                2,
                JSONObject().put("status", "old"),
            )
            assertFalse(stale.getBoolean("applied"))
            assertTrue(stale.getBoolean("conflict"))
            assertEquals(3, stale.getLong("local_version"))
            val divergent = store.putProgress(
                "project:conflict-test",
                "project",
                3,
                JSONObject().put("status", "different"),
            )
            assertFalse(divergent.getBoolean("applied"))
            assertTrue(divergent.getBoolean("conflict"))
            assertTrue(store.tombstone("project:conflict-test", 4))
            assertTrue(store.get("project:conflict-test")!!.getBoolean("tombstone"))
        } finally {
            store.close()
            context.deleteDatabase("vishnu-data-plane.db")
        }
    }

    @Test
    fun androidDirectHomeUsesPlainBrowserIntentForTheValidatedLoopbackUrl() {
        val allowed = "http://127.0.0.1:8790/web/"
        val uri = LocalDirectHomeLaunch.validatedUri(true, true, allowed)
        assertNotNull("Explicit debug Direct Home should validate its local URL", uri)

        val intent = LocalDirectHomeLaunch.browserIntent(uri!!)
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals(allowed, intent.data.toString())
        assertNull("Local Direct Home must use the default system browser, without a Custom Tab package", intent.`package`)
        assertFalse("Local Direct Home must not add Custom Tab session extras", intent.hasExtra("android.support.customtabs.extra.SESSION"))
        assertNull("Opt-out builds must not obtain a local browser intent", LocalDirectHomeLaunch.validatedUri(true, false, allowed))
        assertNull("Release builds must not obtain a local browser intent", LocalDirectHomeLaunch.validatedUri(false, true, allowed))
    }

    @Test
    fun androidDirectHomeUrlRequiresDebugOptInAndExactLocalOrigin() {
        val allowed = "http://127.0.0.1:8775/web/"
        assertEquals(allowed, LocalDirectHomeLaunch.validatedUri(true, true, allowed).toString())
        assertEquals("http://localhost:8775/web/",
            LocalDirectHomeLaunch.validatedUri(true, true, "http://localhost:8775/web/").toString())
        assertNull(LocalDirectHomeLaunch.validatedUri(false, true, allowed))
        assertNull(LocalDirectHomeLaunch.validatedUri(true, false, allowed))
        listOf(
            "https://127.0.0.1:8775/web/",
            "http://192.168.1.20:8775/web/",
            "http://0.0.0.0:8775/web/",
            "http://example.test:8775/web/",
            "http://user@127.0.0.1:8775/web/",
            "http://127.0.0.1:8775/web/?next=/login",
            "http://127.0.0.1:8775/web/#login",
            "http://127.0.0.1/web/",
            "http://127.0.0.1:8775/",
        ).forEach { url ->
            assertNull("Unsafe Direct Home URL must be rejected: $url",
                LocalDirectHomeLaunch.validatedUri(true, true, url))
        }
    }

    @Test
    fun androidLauncherDefaultsToNormalOnboardingWithoutExplicitDebugOptIn() {
        if (BuildConfig.VISHNU_DIRECT_HOME_DEV) {
            assertTrue("Direct Home is allowed only in the debug build", BuildConfig.DEBUG)
            assertNotNull(LocalDirectHomeLaunch.validatedUri(
                BuildConfig.DEBUG, BuildConfig.VISHNU_DIRECT_HOME_DEV, BuildConfig.VISHNU_DIRECT_HOME_URL,
            ))
        } else {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
            val prefs = EncryptedSharedPreferences.create(
                context,
                "personal_ai_device",
                key,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
            val previousDevice = prefs.getString("device", null)
            val previousBearer = prefs.getString("bearer", null)
            prefs.edit().remove("device").remove("bearer").commit()
            try {
                ActivityScenario.launch(ConnectActivity::class.java).use { scenario ->
                    scenario.onActivity { activity ->
                        assertTrue("Normal launcher must retain owner setup when Direct Home is off",
                            containsText(activity.window.decorView, "Welcome to Vishnu"))
                    }
                }
            } finally {
                prefs.edit().apply {
                    if (previousDevice == null) remove("device") else putString("device", previousDevice)
                    if (previousBearer == null) remove("bearer") else putString("bearer", previousBearer)
                }.commit()
            }
        }
    }

    @Test
    fun localOfflineProgressIsJournaledUntilAcknowledged() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        context.deleteDatabase("vishnu-data-plane.db")
        val store = MobileDataPlaneStore(context)
        try {
            val local = store.putLocalProgress(
                "project:offline-phone",
                "project",
                JSONObject().put("project_name", "Rudra").put("status", "active").put("next_step", "Continue on laptop"),
            )
            assertTrue(local.getBoolean("applied"))
            assertEquals(1, local.getLong("version"))
            val sourceEventId = local.getString("source_event_id")
            val pending = store.pending().getJSONArray("events")
            assertEquals(1, pending.length())
            assertEquals(sourceEventId, pending.getJSONObject(0).getString("source_event_id"))
            assertEquals("Continue on laptop", pending.getJSONObject(0).getJSONObject("payload").getString("next_step"))
            assertTrue(store.acknowledge(sourceEventId))
            assertEquals(0, store.pending().getJSONArray("events").length())
        } finally {
            store.close()
            context.deleteDatabase("vishnu-data-plane.db")
        }
    }
}
