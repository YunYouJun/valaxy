import SwiftUI
import WebKit

@main
struct ValaxyPreviewApp: App {
    var body: some Scene {
        WindowGroup { EditorView() }
    }
}

private struct WebArticle: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private struct EditorView: View {
    @State private var theme = "yun"
    @State private var session: PreviewSession?
    @State private var source = """
    ---
    title: 云中的散步
    ---
    ## 雨后

    穿过茶园，沿着石阶一直走到溪边。[^1]

    [^1]: 带上雨伞。
    """

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text("Valaxy").font(.title2.bold())
                Picker("主题", selection: $theme) {
                    Text("Yun").tag("yun")
                    Text("Press").tag("press")
                }.pickerStyle(.segmented)
                Button("重载") {
                    if session?.reloadBundled(.init(source: source)) != true { open() }
                }
            }.padding(.horizontal)
            TextEditor(text: $source)
                .accessibilityIdentifier("draft-editor")
                .font(.system(.body, design: .monospaced))
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .frame(maxHeight: 185)
                .padding(.horizontal)
                .onChange(of: source) { _, text in session?.update(.init(source: text), fromInput: true) }
            Divider()
            if let session {
                PreviewPane(session: session).id(ObjectIdentifier(session))
            } else {
                Text("请先运行 pnpm build:playground 并重新生成 Xcode 工程。")
            }
        }
        .onAppear(perform: open)
        .onDisappear {
            session?.stop()
            session = nil
        }
        .onChange(of: theme) { _, _ in open() }
    }

    private func open() {
        session?.stop()
        guard let site = try? BundledSite(theme: theme) else {
            session = nil
            return
        }
        let url = URL(string: "valaxy-preview://bundle/embed/index.html")!
        let next = PreviewSession(endpoint: url, buildID: site.buildID, bundle: site)
        next.webView.accessibilityIdentifier = "preview-webview-\(theme)"
        next.update(.init(source: source))
        session = next
    }
}

private struct PreviewPane: View {
    @ObservedObject var session: PreviewSession

    var body: some View {
        VStack {
            HStack {
                Text(session.status).lineLimit(2).accessibilityIdentifier("preview-status")
                Spacer()
                Button(session.measuring ? "测量中…" : "测量", action: session.measure)
                    .disabled(!session.ready || session.measuring)
            }.font(.callout).padding(.horizontal)
            VStack(spacing: 2) {
                if !session.inputTiming.isEmpty { Text(session.inputTiming).accessibilityIdentifier("input-timing") }
                if !session.metrics.isEmpty { Text(session.metrics).accessibilityIdentifier("preview-metrics") }
            }
            .font(.caption).foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true).padding(.horizontal)
            WebArticle(webView: session.webView)
        }
    }
}
