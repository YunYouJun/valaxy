import WebKit

/// Serve only the current, prebuilt theme from the app bundle, without a network listener.
final class BundledSite: NSObject, WKURLSchemeHandler {
    static let scheme = "valaxy-preview"
    private let folder: URL
    let buildID: String
    private(set) var bytes = 0

    init(theme: String) throws {
        let root = Bundle.main.resourceURL!.appendingPathComponent("themes", isDirectory: true)
        guard ["yun", "press"].contains(theme) else { throw URLError(.badURL) }
        // Compare the directory and its files with the same Foundation path normalization.
        folder = root.appendingPathComponent(theme, isDirectory: true).standardizedFileURL
        struct Manifest: Decodable { let buildId: String }
        let json = try Data(contentsOf: folder.appendingPathComponent("manifest.json"))
        buildID = try JSONDecoder().decode(Manifest.self, from: json).buildId
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "bundle",
              url.path == "/embed/index.html" || url.path.hasPrefix("/assets/"),
              let mime = [
                "html": "text/html", "js": "text/javascript", "css": "text/css",
                "woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf",
                "svg": "image/svg+xml", "png": "image/png", "webp": "image/webp",
                "jpg": "image/jpeg", "jpeg": "image/jpeg",
              ][url.pathExtension] else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        do {
            let file = folder.appendingPathComponent(url.path).standardizedFileURL
            guard file.path.hasPrefix(folder.path + "/") else { throw URLError(.badURL) }
            let data = try Data(contentsOf: file)
            let headers = ["Content-Type": mime, "Content-Length": String(data.count), "Access-Control-Allow-Origin": "*"]
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
            bytes += data.count
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        } catch {
            task.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
