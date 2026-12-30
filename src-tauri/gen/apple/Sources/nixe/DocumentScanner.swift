import UIKit
import VisionKit

/// *Scan document* (#1399): shows the document camera of iOS and hands the scanned pages to the
/// core (`src-tauri/src/document_scanner.rs`, `docs/ios.md`, "Document scanner"). Swift because
/// VisionKit has no Rust binding (ADR 0004, amendment).
///
/// The core calls `nixe_scan_document` with a context and a callback. The callback is called
/// exactly once, with the context: the folder of the pages and their count, `0` for a cancel, or
/// the reason and `-1` for a failure. The pages are written losslessly as `01.png`, `02.png`, …
/// into a new temporary folder; the core converts them and removes the folder.
public typealias ScanDone = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>?, Int32) -> Void

@_cdecl("nixe_scan_document")
public func nixeScanDocument(_ context: UnsafeMutableRawPointer?, _ done: ScanDone) {
    let report: (String, Int32) -> Void = { text, pages in
        text.withCString { done(context, $0, pages) }
    }
    DispatchQueue.main.async {
        DocumentScanner.start { result in
            switch result {
            case .pages(let folder, let count): report(folder.path, Int32(count))
            case .cancelled: report("", 0)
            case .failed(let reason): report(reason, -1)
            }
        }
    }
}

final class DocumentScanner: NSObject, VNDocumentCameraViewControllerDelegate {
    enum Result {
        case pages(URL, Int)
        case cancelled
        case failed(String)
    }

    /// The scanner while the camera shows: the camera holds its delegate weakly.
    private static var current: DocumentScanner?

    private let finish: (Result) -> Void

    private init(finish: @escaping (Result) -> Void) {
        self.finish = finish
    }

    /// Shows the camera over the top view controller; on the main thread.
    static func start(finish: @escaping (Result) -> Void) {
        guard VNDocumentCameraViewController.isSupported else {
            finish(.failed("this device has no document camera"))
            return
        }
        guard current == nil else {
            finish(.failed("the document camera is open already"))
            return
        }
        guard let presenter = topViewController() else {
            finish(.failed("no view to show the document camera over"))
            return
        }
        let scanner = DocumentScanner(finish: finish)
        current = scanner
        let camera = VNDocumentCameraViewController()
        camera.delegate = scanner
        presenter.present(camera, animated: true)
    }

    func documentCameraViewController(
        _ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan
    ) {
        controller.dismiss(animated: true) {
            // Off the main thread: encoding many pages takes a moment.
            DispatchQueue.global(qos: .userInitiated).async {
                self.end(Self.write(scan))
            }
        }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        controller.dismiss(animated: true) { self.end(.cancelled) }
    }

    func documentCameraViewController(
        _ controller: VNDocumentCameraViewController, didFailWithError error: Error
    ) {
        controller.dismiss(animated: true) { self.end(.failed(error.localizedDescription)) }
    }

    private func end(_ result: Result) {
        finish(result)
        DispatchQueue.main.async { Self.current = nil }
    }

    /// Writes each page as PNG into a new temporary folder, one page in memory at a time.
    static func write(_ scan: VNDocumentCameraScan) -> Result {
        guard scan.pageCount > 0 else { return .cancelled }
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("scan-" + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            for index in 0..<scan.pageCount {
                try autoreleasepool {
                    let image = DispatchQueue.main.sync { scan.imageOfPage(at: index) }
                    guard let png = image.pngData() else {
                        throw NSError(
                            domain: "dev.nixe.app.scan", code: 1,
                            userInfo: [NSLocalizedDescriptionKey: "page \(index + 1) not encoded"])
                    }
                    let name = String(format: "%02d.png", index + 1)
                    try png.write(to: folder.appendingPathComponent(name))
                }
            }
            return .pages(folder, scan.pageCount)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            return .failed(error.localizedDescription)
        }
    }

    /// The view controller on top of the key window, where the camera is presented.
    static func topViewController() -> UIViewController? {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first(where: \.isKeyWindow)
        var top = window?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }
}
