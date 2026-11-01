import ExpoModulesCore

public class ComposerKeysModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ComposerKeys")

    View(ComposerKeysView.self) {
      Events("onSubmit")
    }
  }
}
