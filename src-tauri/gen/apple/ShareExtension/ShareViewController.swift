import UIKit
import UniformTypeIdentifiers

/// "Share → Nixe" (#945, #1398): writes the shared URL and its title, or each shared image, as one
/// entry into the share queue in the container of the app group. The app saves a link as a link
/// note and an image into the inbox, and removes the entry (`src-tauri/src/links/share.rs`,
/// `docs/links.md`, "Share from iOS"). The extension shows no view of its own: it writes the
/// entries and closes.
final class ShareViewController: UIViewController {
    /// The app group of the app and of the extension (both entitlements).
    static let appGroup = "group.dev.nixe.app"
    /// The folder of the queue in the container of the app group.
    static let queueDir = "share-queue"
    /// The version of an entry; the app skips an entry of a version it does not know.
    static let version = 1
    /// The version of an entry that names its kind, as an image entry does.
    static let kindsVersion = 2
    /// An image lies next to its entry as `<id>.image`; only the app reads it.
    static let imageSuffix = ".image"
    /// The images of one share that are queued (the activation rule allows as many).
    static let maxImages = 20
    /// A larger image is skipped, as on Android.
    static let maxImageBytes = 50 * 1024 * 1024

    private var started = false

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { @MainActor in
            let queued = await self.queueShared()
            if queued {
                self.extensionContext?.completeRequest(returningItems: nil)
            } else {
                self.extensionContext?.cancelRequest(
                    withError: NSError(domain: "dev.nixe.app.share", code: 1))
            }
        }
    }

    /// Queues every image and every `http(s)` URL of the shared items; true when one was queued.
    private func queueShared() async -> Bool {
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        var queued = false
        var images = 0
        for item in items {
            let title = (item.attributedTitle ?? item.attributedContentText)?.string
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                    guard images < Self.maxImages else { continue }
                    images += 1
                    if await Self.enqueueImage(provider, index: images) { queued = true }
                } else if let url = await Self.url(of: provider),
                    Self.enqueue(url: url, title: title)
                {
                    queued = true
                }
            }
        }
        return queued
    }

    /// Copies the image file of `provider` next to a new entry, without decoding it: the
    /// extension has little memory. False when there is no file, it is too large or a write fails.
    static func enqueueImage(_ provider: NSItemProvider, index: Int) async -> Bool {
        guard let dir = queueDirectory() else { return false }
        let id = entryId(index: index)
        let image = dir.appendingPathComponent(id + imageSuffix)
        let pathExtension: String? = await withCheckedContinuation { done in
            _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) {
                file, _ in
                // The file is removed when this returns, so it is copied here.
                done.resume(returning: file.flatMap { copy($0, to: image) })
            }
        }
        guard let pathExtension else { return false }
        var name = provider.suggestedName ?? "Image"
        if !pathExtension.isEmpty, !name.lowercased().hasSuffix("." + pathExtension.lowercased()) {
            name += "." + pathExtension
        }
        let entry: [String: Any] = [
            "version": kindsVersion, "kind": "image", "file": image.lastPathComponent,
            "name": name, "shared": sharedNow(),
        ]
        if write(entry, id: id, in: dir) { return true }
        try? FileManager.default.removeItem(at: image)
        return false
    }

    /// Copies `file` to `target` (under `.partial` first); its extension, or nil when it is too
    /// large or the copy fails.
    static func copy(_ file: URL, to target: URL) -> String? {
        let size = (try? file.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        guard size > 0, size <= maxImageBytes else { return nil }
        let partial = target.appendingPathExtension("partial")
        do {
            try FileManager.default.createDirectory(
                at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? FileManager.default.removeItem(at: partial)
            try FileManager.default.copyItem(at: file, to: partial)
            try FileManager.default.moveItem(at: partial, to: target)
            return file.pathExtension
        } catch {
            try? FileManager.default.removeItem(at: partial)
            return nil
        }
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

    /// Writes one entry, version 1: `{"version", "url", "title", "shared"}`.
    static func enqueue(url: URL, title: String?) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
            let dir = queueDirectory()
        else { return false }
        var entry: [String: Any] = [
            "version": version,
            "url": url.absoluteString,
            "shared": sharedNow(),
        ]
        if let title = title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty {
            entry["title"] = title
        }
        return write(entry, id: entryId(index: 0), in: dir)
    }

    /// The folder of the queue in the container of the app group.
    static func queueDirectory() -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent(queueDir, isDirectory: true)
    }

    /// `<milliseconds>-<index>-<uuid>`: the app reads the entries in name order.
    static func entryId(index: Int) -> String {
        let millis = Int64(Date().timeIntervalSince1970 * 1000)
        return String(format: "%013lld-%03d-%@", millis, index, UUID().uuidString)
    }

    /// Now, RFC 3339 in the local time zone.
    static func sharedNow() -> String {
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = TimeZone.current
        return formatter.string(from: Date())
    }

    /// Writes `entry` as `<id>.json`. It is written under another name first and then renamed,
    /// so the app never reads half an entry (the app reads only `*.json`).
    static func write(_ entry: [String: Any], id: String, in dir: URL) -> Bool {
        let partial = dir.appendingPathComponent(id + ".partial")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let data = try JSONSerialization.data(withJSONObject: entry)
            try data.write(to: partial)
            try FileManager.default.moveItem(
                at: partial, to: dir.appendingPathComponent(id + ".json"))
            return true
        } catch {
            try? FileManager.default.removeItem(at: partial)
            return false
        }
    }
}
