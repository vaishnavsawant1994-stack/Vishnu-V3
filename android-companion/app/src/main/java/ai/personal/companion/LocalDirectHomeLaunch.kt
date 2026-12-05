package ai.personal.companion

import android.content.Intent
import android.net.Uri
import java.util.Locale

/** Guards the Android-only local development launch before any auth/setup UI is skipped. */
internal object LocalDirectHomeLaunch {
    fun browserIntent(uri: Uri): Intent = Intent(Intent.ACTION_VIEW, uri)

    fun validatedUri(debugBuild: Boolean, explicitlyEnabled: Boolean, rawUrl: String): Uri? {
        if (!debugBuild || !explicitlyEnabled || rawUrl.isBlank() || rawUrl.any(Char::isWhitespace)) return null
        val uri = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        if (uri.scheme != "http" || host !in setOf("127.0.0.1", "localhost")) return null
        if (uri.port !in 1024..65535 || uri.userInfo != null) return null
        if (uri.encodedPath != "/web/" || uri.encodedQuery != null || uri.encodedFragment != null) return null
        return uri
    }
}
