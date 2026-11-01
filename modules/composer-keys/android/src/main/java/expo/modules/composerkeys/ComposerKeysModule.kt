package expo.modules.composerkeys

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ComposerKeysModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ComposerKeys")

    View(ComposerKeysView::class) {
      Events("onSubmit")
    }
  }
}
