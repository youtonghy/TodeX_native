import ExpoModulesCore
import UIKit

/// One app-level shortcut as JS sends it: ⌘ with `input`, plus Shift and Option as given.
struct AppShortcutRecord: Record {
  @Field var id: String = ""
  @Field var input: String = ""
  @Field var shift: Bool = false
  @Field var alt: Bool = false
  @Field var title: String = ""
}

/// Holds the app-level `UIKeyCommand`s. They sit on the main window's root
/// view controller, which is in the responder chain of every screen and of
/// what they present (sheets, modals), and which UIKit asks when nothing has
/// the keyboard focus; iPadOS's ⌘-hold overlay lists them under their
/// titles. A command's action travels the responder chain from the first
/// responder (`todexPerformAppShortcut`, added to every responder below), so
/// whichever responder receives it reports the same id. Main thread only.
final class AppShortcutCenter {
  static let shared = AppShortcutCenter()

  /// Sends a pressed shortcut's id to JS.
  var emit: ((String) -> Void)?
  private weak var host: UIViewController?
  private var commands: [UIKeyCommand] = []

  func set(_ shortcuts: [AppShortcutRecord]) {
    clear()
    guard let root = mainRootViewController() else { return }
    commands = shortcuts.map { shortcut in
      var flags: UIKeyModifierFlags = [.command]
      if shortcut.shift { flags.insert(.shift) }
      if shortcut.alt { flags.insert(.alternate) }
      let command = UIKeyCommand(
        title: shortcut.title,
        image: nil,
        action: #selector(UIResponder.todexPerformAppShortcut(_:)),
        input: shortcut.input,
        modifierFlags: flags,
        propertyList: shortcut.id
      )
      command.discoverabilityTitle = shortcut.title
      // Ahead of a focused text view's own handling of the same keys.
      command.wantsPriorityOverSystemBehavior = true
      return command
    }
    commands.forEach { root.addKeyCommand($0) }
    host = root
  }

  func clear() {
    if let host = host {
      commands.forEach { host.removeKeyCommand($0) }
    }
    commands = []
    host = nil
  }

  func perform(_ command: UIKeyCommand) {
    guard let id = command.propertyList as? String else { return }
    emit?(id)
  }

  /// The app's own window (beUI's overlays open windows of their own, which may be key).
  private func mainRootViewController() -> UIViewController? {
    if let window = UIApplication.shared.delegate?.window, let root = window?.rootViewController {
      return root
    }
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    return (windows.first { $0.isKeyWindow } ?? windows.first)?.rootViewController
  }
}

extension UIResponder {
  /// The app shortcuts' action, prefixed so it cannot meet a selector of UIKit's or another library's.
  @objc func todexPerformAppShortcut(_ sender: UIKeyCommand) {
    AppShortcutCenter.shared.perform(sender)
  }
}
