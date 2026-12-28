import Foundation
import UIKit

struct ValidateResponse: Decodable {
    let ok: Bool
    let token: String?
    let expires_at: String?
    let features: [String: Bool]?
    let version: String?
    let error: String?
}

@MainActor
final class AuthClient: ObservableObject {
    @Published var key: String = ""
    @Published var isLoading: Bool = false
    @Published var isAuthed: Bool = false
    @Published var status: String = "Enter key"
    @Published var token: String?
    @Published var expiresAt: String?
    @Published var features: [String: Bool] = [
        "esp": false,
        "misc": false,
        "aimbot": false,
        "headshot": false
    ]

    private let endpoint = URL(string: "https://tashixlol-panel.onrender.com/tashixlol/api/v1/auth/validate")!

    var hwid: String {
        UIDevice.current.identifierForVendor?.uuidString ?? "ios-unknown"
    }

    func validate() async {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            status = "Key is empty"
            return
        }

        isLoading = true
        status = "Checking key (cold start may take ~50s)..."
        isAuthed = false

        var req = URLRequest(url: endpoint)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 90

        let payload: [String: Any] = [
            "key": trimmed,
            "hwid": hwid,
            "version": "1.0"
        ]

        do {
            req.httpBody = try JSONSerialization.data(withJSONObject: payload)
            let (data, response) = try await URLSession.shared.data(for: req)

            guard let http = response as? HTTPURLResponse else {
                status = "No HTTP response"
                isLoading = false
                return
            }

            let decoded = try JSONDecoder().decode(ValidateResponse.self, from: data)

            if decoded.ok, let token = decoded.token {
                self.token = token
                self.expiresAt = decoded.expires_at
                if let f = decoded.features {
                    for (k, v) in f { self.features[k] = v }
                }
                self.isAuthed = true
                self.status = "Authed until \(decoded.expires_at ?? "?")"
            } else {
                self.isAuthed = false
                self.status = "Rejected: \(decoded.error ?? "http_\(http.statusCode)")"
            }
        } catch {
            self.isAuthed = false
            self.status = "Error: \(error.localizedDescription)"
        }

        isLoading = false
    }

    func logout() {
        isAuthed = false
        token = nil
        expiresAt = nil
        status = "Logged out"
        features = ["esp": false, "misc": false, "aimbot": false, "headshot": false]
    }
}
