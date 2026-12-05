#if DEBUG
import Foundation

/// Debug-build-only bridge from the iOS companion to a loopback Direct Home PWA.
/// Release builds do not compile this type, so it cannot bypass production auth.
enum LocalDirectHomeLaunch {
    static var rawOptIn: String {
        Bundle.main.object(forInfoDictionaryKey: "VishnuDirectHomeURL") as? String ?? ""
    }

    static var isOptedIn: Bool {
        !rawOptIn.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    static var configuredURL: URL? { validatedURL(rawOptIn) }

    static func validatedURL(_ raw: String) -> URL? {
        guard !raw.isEmpty, raw == raw.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.contains(where: { $0.isWhitespace }),
              var parts = URLComponents(string: raw),
              parts.scheme == "http",
              let host = parts.host?.lowercased(),
              host == "127.0.0.1" || host == "localhost",
              let port = parts.port, (1024...65535).contains(port),
              parts.user == nil, parts.password == nil,
              parts.percentEncodedPath == "/web/",
              parts.query == nil, parts.fragment == nil else { return nil }
        parts.scheme = "http"
        return parts.url
    }

    static func accessOptionsURL(for homeURL: URL) -> URL? {
        guard validatedURL(homeURL.absoluteString) != nil else { return nil }
        guard var parts = URLComponents(url: homeURL, resolvingAgainstBaseURL: false) else { return nil }
        parts.path = "/iphone/api/access/options"
        parts.query = nil
        parts.fragment = nil
        return parts.url
    }

    static func confirmsDirectHome(_ data: Data) -> Bool {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return object["direct_home_dev"] as? Bool == true
            && object["creation_available"] as? Bool == false
            && object["restore_available"] as? Bool == false
            && object["local_setup_available"] as? Bool == false
    }

    static func serverConfirmsDirectHome(at homeURL: URL) async -> Bool {
        guard let endpoint = accessOptionsURL(for: homeURL) else { return false }
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 4)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse,
                  http.statusCode == 200,
                  response.url == endpoint else { return false }
            return confirmsDirectHome(data)
        } catch {
            return false
        }
    }
}
#endif
