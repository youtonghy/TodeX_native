import ExpoModulesCore

/// iOS suspends a backgrounded app and offers no service that keeps a socket
/// open, so the background link is Android only: this stub says so, and
/// conversation alerts arrive only while the app runs.
public class BackgroundLinkModule: Module {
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
  }
}
