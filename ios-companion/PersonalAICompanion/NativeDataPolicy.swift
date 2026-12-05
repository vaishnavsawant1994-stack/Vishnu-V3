import Foundation

enum NativeDataPolicy: String, CaseIterable, Identifiable {
    case deviceOnly = "device_only"
    case progressOnly = "progress_only"
    case syncEverywhere = "sync_everywhere"
    case onDemand = "on_demand"

    var id: String { rawValue }

    var title: String {
        switch self {
        case .deviceOnly: return "Device Only"
        case .progressOnly: return "Progress Only — Recommended"
        case .syncEverywhere: return "Sync Everywhere"
        case .onDemand: return "On Demand"
        }
    }

    func explanation(runtimeLocation: String) -> String {
        switch self {
        case .deviceOnly:
            return "Keep data only on the device running \(runtimeLocation). No automatic copies are created."
        case .progressOnly:
            return "Share only the minimum continuation state needed across trusted devices. Recommended for most owners."
        case .syncEverywhere:
            return "Keep permitted data available across trusted devices. Changing this default never moves existing data."
        case .onDemand:
            return "Keep data at its current location and reach it securely only when needed. No automatic copies are made."
        }
    }
}
