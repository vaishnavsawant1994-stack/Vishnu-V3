package ai.personal.companion

/** Resolves the authenticated PWA entry used by the Android Custom Tab. */
internal object VishnuWebRuntime {
    fun homeUrl(configuredUrl: String?, pairedBase: String?): String? {
        val origin = sequenceOf(configuredUrl, pairedBase)
            .mapNotNull { candidate ->
                candidate?.trim()?.takeIf { it.isNotEmpty() }?.let {
                    runCatching { PairingPayloadParser.normalizeOrigin(it) }.getOrNull()
                }
            }
            .firstOrNull() ?: return null
        return "$origin/web/"
    }
}
