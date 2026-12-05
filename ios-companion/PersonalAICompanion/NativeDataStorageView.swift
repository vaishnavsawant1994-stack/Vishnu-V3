import SwiftUI

enum NativeDataStorageRoute {
    static func settingsURL(baseURL: String, allowLocalHTTP: Bool) -> URL? {
        guard let origin = try? PairingPayload.normalizeOrigin(baseURL, allowLocalHTTP: allowLocalHTTP),
              var components = URLComponents(string: origin) else { return nil }
        components.path = "/iphone/"
        components.query = nil
        components.fragment = "settings/storage"
        return components.url
    }
}

struct NativeDataStorageView: View {
    @ObservedObject var companion: CompanionStore
    @State private var status: MobileDataPlaneLocalStatus?
    @State private var isRefreshing = false
    @State private var lastUpdated: Date?
    private let dataPlane = MobileDataPlaneStore()

    private var settingsURL: URL? {
        NativeDataStorageRoute.settingsURL(
            baseURL: companion.baseURL,
            allowLocalHTTP: companion.allowInsecureDevelopment
        )
    }

    var body: some View {
        Form {
            Section("Progress on this iPhone") {
                LabeledContent("Local progress records", value: String(status?.items ?? 0))
                LabeledContent("Removed records retained", value: String(status?.tombstones ?? 0))
                LabeledContent("Changes waiting to sync", value: String(status?.pendingLocalEvents ?? 0))
                LabeledContent("Raw file bytes", value: status?.rawFileBytesStored == true ? "Present" : "None")
                LabeledContent("Credentials and secrets", value: status?.secretsStored == true ? "Present" : "None")
                LabeledContent("File protection", value: status?.fileProtection ?? "Not reported")

                Button {
                    Task { await refresh() }
                } label: {
                    Label(isRefreshing ? "Refreshing…" : "Refresh local status", systemImage: "arrow.clockwise")
                }
                .disabled(isRefreshing)

                if let lastUpdated {
                    Text("Updated \(lastUpdated.formatted(date: .omitted, time: .shortened))")
                        .font(PersonalAITheme.Typography.supporting)
                        .foregroundStyle(.secondary)
                }
            }

            Section("How this phone stores data") {
                Text("The local progress store keeps only the metadata needed for continuity and sync. It does not store raw files or provider credentials. Progress records use complete file protection.")
                    .font(PersonalAITheme.Typography.supporting)
                Text("This phone uses the Progress Only policy for its local continuation store. Changing a runtime-wide default does not move existing data.")
                    .font(PersonalAITheme.Typography.supporting)
            }

            Section("Runtime storage policies") {
                Text("Global and per-data-type defaults are managed by Vishnu’s authenticated Data & Storage settings.")
                    .font(PersonalAITheme.Typography.supporting)
                if let settingsURL {
                    Link(destination: settingsURL) {
                        Label("Open Data & Storage settings", systemImage: "arrow.up.right.square")
                    }
                    Text("Vishnu may ask you to sign in before showing or changing runtime-wide policies.")
                        .font(PersonalAITheme.Typography.supporting)
                        .foregroundStyle(.secondary)
                } else {
                    Text("Pair this iPhone with a secure Vishnu runtime to open its storage settings.")
                        .font(PersonalAITheme.Typography.supporting)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(PersonalAITheme.ColorToken.background)
        .navigationTitle("Data & Storage")
        .navigationBarTitleDisplayMode(.inline)
        .task { await refresh() }
    }

    @MainActor
    private func refresh() async {
        guard !isRefreshing else { return }
        isRefreshing = true
        status = await dataPlane.localStatus()
        lastUpdated = Date()
        isRefreshing = false
    }
}
