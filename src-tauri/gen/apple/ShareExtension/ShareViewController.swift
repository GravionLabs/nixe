import UIKit
import UniformTypeIdentifiers

/// "Share → Nixe" (#945): writes the shared URL and its title as one entry into the share queue
/// in the container of the app group. The app saves the entry as a link note and removes it
/// (`src-tauri/src/links/share.rs`, `docs/links.md`, "Share from iOS"). The extension shows no
/// view of its own: it writes the entry and closes.
final class ShareViewController: UIViewController {
    /// The app group of the app and of the extension (both entitlements).
    static let appGroup = "group.dev.nixe.app"
    /// The folder of the queue in the container of the app group.
    static let queueDir = "share-queue"
    /// The version of an entry; the app skips an entry of a version it does not know.
    static let version = 1

    private var started = false

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { @MainActor in
            let queued = await self.queueSharedURLs()
            if queued {
                self.extensionContext?.completeRequest(returningItems: nil)
            } else {
                self.extensionContext?.cancelRequest(
                    withError: NSError(domain: "dev.nixe.app.share", code: 1))
            }
        }
    }

    /// Queues every `http(s)` URL of the shared items; true when one was queued.
    private func queueSharedURLs() async -> Bool {
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        var queued = false
        for item in items {
            let title = (item.attributedTitle ?? item.attributedContentText)?.string
            for provider in item.attachments ?? [] {
                if let url = await Self.url(of: provider), Self.enqueue(url: url, title: title) {
                    queued = true
                }
            }
        }
        return queued
    }

    /// The URL of an attachment: a URL, or a text that is one URL.
    static func url(of provider: NSItemProvider) async -> URL? {
        let urlType = UTType.url.identifier
        if provider.hasItemConformingToTypeIdentifier(urlType),
            let item = try? await provider.loadItem(forTypeIdentifier: urlType, options: nil)
        {
            if let url = item as? URL { return url }
            if let data = item as? Data { return URL(dataRepresentation: data, relativeTo: nil) }
            if let text = item as? String { return URL(string: text) }
        }
        let textType = UTType.plainText.identifier
        if provider.hasItemConformingToTypeIdentifier(textType),
            let text = try? await provider.loadItem(forTypeIdentifier: textType, options: nil)
                as? String
        {
            return URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return nil
    }

    /// Writes one entry, version 1: `{"version", "url", "title", "shared"}` into
    /// `<milliseconds>-<uuid>.json`. It is written under another name first and then renamed,
    /// so the app never reads half an entry (the app reads only `*.json`).
    static func enqueue(url: URL, title: String?) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
            let container = FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: appGroup)
        else { return false }
        let dir = container.appendingPathComponent(queueDir, isDirectory: true)
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = TimeZone.current
        let now = Date()
        var entry: [String: Any] = [
            "version": version,
            "url": url.absoluteString,
            "shared": formatter.string(from: now),
        ]
        if let title = title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty {
            entry["title"] = title
        }
        let millis = Int64(now.timeIntervalSince1970 * 1000)
        let name = String(format: "%013lld-%@", millis, UUID().uuidString)
        let partial = dir.appendingPathComponent(name + ".partial")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: entry)
            try data.write(to: partial)
            try FileManager.default.moveItem(
                at: partial, to: dir.appendingPathComponent(name + ".json"))
            return true
        } catch {
            try? FileManager.default.removeItem(at: partial)
            return false
        }
    }
}
