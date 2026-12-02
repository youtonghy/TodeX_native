import ExpoModulesCore

public class ComposerKeysModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ComposerKeys")

    // App-level shortcuts (`AppShortcuts.swift`); the composer's Return is the view below.
    Events("onShortcut")

    OnCreate { [weak self] in
      DispatchQueue.main.async {
        AppShortcutCenter.shared.emit = { id in
          self?.sendEvent("onShortcut", ["id": id])
        }
      }
    }

    OnDestroy {
      DispatchQueue.main.async {
        AppShortcutCenter.shared.emit = nil
        AppShortcutCenter.shared.clear()
      }
    }

    Function("setShortcuts") { (shortcuts: [AppShortcutRecord]) in
      DispatchQueue.main.async {
        AppShortcutCenter.shared.set(shortcuts)
      }
    }

    View(ComposerKeysView.self) {
      Events("onSubmit")
    }
  }
}
