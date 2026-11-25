import ExpoModulesCore
import UIKit

/// iOS suspends a backgrounded app and offers no service that keeps a socket
/// open, so the foreground service is Android only: those functions say so.
///
/// What iOS does offer is a little background time: while `setBackgroundTime`
/// is on, leaving the foreground starts a background task, so the JS session
/// keeps its backend links (and its conversation alerts) going until the
/// system's grant runs out (about 30 s, less in Low Power Mode). The task ends
/// when the grant expires or the app returns; iOS then suspends the app as
/// usual.
public class BackgroundLinkModule: Module {
  // Touched on the main thread only.
  private var backgroundTimeEnabled = false
  private var task: UIBackgroundTaskIdentifier = .invalid

  public func definition() -> ModuleDefinition {
    Name("BackgroundLink")

    Events("onStop")

    Function("isSupported") { () -> Bool in
      false
    }

    Function("isRunning") { () -> Bool in
      false
    }

    Function("start") { (_: String, _: String, _: String) -> Bool in
      false
    }

    Function("stop") {}

    Function("setBackgroundTime") { (enabled: Bool) in
      DispatchQueue.main.async {
        self.backgroundTimeEnabled = enabled
        if !enabled { self.endTask() }
      }
    }

    // Called on the main thread from `didEnterBackground`: iOS grants the
    // time only when asked before that callback returns.
    OnAppEntersBackground {
      self.beginTask()
    }

    OnAppEntersForeground {
      self.endTask()
    }

    OnDestroy {
      DispatchQueue.main.async { self.endTask() }
    }
  }

  private func beginTask() {
    guard backgroundTimeEnabled, task == .invalid else { return }
    task = UIApplication.shared.beginBackgroundTask(withName: "TodeX backend links") { [weak self] in
      // The grant ran out: end the task now, or iOS ends the app.
      self?.endTask()
    }
  }

  private func endTask() {
    guard task != .invalid else { return }
    let ending = task
    task = .invalid
    UIApplication.shared.endBackgroundTask(ending)
  }
}
