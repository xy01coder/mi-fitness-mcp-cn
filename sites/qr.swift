// Read the upstream PNG via stdin. No file, web server, clipboard or URL.
import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let imageData = FileHandle.standardInput.readDataToEndOfFile()
guard let qr = NSImage(data:imageData) else { exit(2) }
let window = NSWindow(contentRect:NSRect(x:0,y:0,width:500,height:540),
                      styleMask:[.titled,.closable],backing:.buffered,defer:false)
window.title = "小米账号授权 · 关闭窗口取消"
window.isReleasedWhenClosed = false
window.isRestorable = false
window.backgroundColor = .white
let view = NSImageView(frame:NSRect(x:10,y:56,width:480,height:480))
view.image = qr
view.imageScaling = .scaleProportionallyUpOrDown
window.contentView?.addSubview(view)
let label = NSTextField(labelWithString:"仅限本人扫码。确认是自己的小米账号后再授权。")
label.frame = NSRect(x:10,y:19,width:480,height:24)
label.alignment = .center
label.textColor = .black
label.font = .systemFont(ofSize:16)
window.contentView?.addSubview(label)
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps:true)
NotificationCenter.default.addObserver(forName:NSWindow.willCloseNotification, object:window,queue:.main){_ in exit(1)}
app.run()
