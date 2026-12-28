import SwiftUI

struct ContentView: View {
    @StateObject private var auth = AuthClient()

    var body: some View {
        NavigationView {
            Form {
                Section("License") {
                    TextField("TASHI-XXXX-XXXX-XXXX-XXXX", text: $auth.key)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()

                    HStack {
                        Text("HWID")
                        Spacer()
                        Text(auth.hwid.prefix(18) + "...")
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }

                    Button {
                        Task { await auth.validate() }
                    } label: {
                        HStack {
                            if auth.isLoading { ProgressView() }
                            Text(auth.isLoading ? "Validating..." : "Validate Key")
                        }
                    }
                    .disabled(auth.isLoading)

                    Text(auth.status)
                        .font(.footnote)
                        .foregroundColor(auth.isAuthed ? .green : .secondary)
                }

                Section("Menu") {
                    featureToggle("esp", "ESP")
                    featureToggle("misc", "Misc")
                    featureToggle("aimbot", "Aimbot")
                    featureToggle("headshot", "Headshot")
                }
                .disabled(!auth.isAuthed)

                if auth.isAuthed {
                    Section {
                        Button("Logout", role: .destructive) {
                            auth.logout()
                        }
                    }
                }
            }
            .navigationTitle("TashiXLol Menu")
        }
    }

    private func featureToggle(_ key: String, _ label: String) -> some View {
        Toggle(isOn: Binding(
            get: { auth.features[key] ?? false },
            set: { auth.features[key] = $0 }
        )) {
            Text(label)
        }
    }
}
