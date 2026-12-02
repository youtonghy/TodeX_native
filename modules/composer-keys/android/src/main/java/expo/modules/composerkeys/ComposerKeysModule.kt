package expo.modules.composerkeys

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ComposerKeysModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ComposerKeys")

    // App-level shortcuts (`AppShortcuts.kt`); the composer's Enter is the view below.
    Events("onShortcut")

    OnCreate {
      AppShortcutCenter.emit = { id -> sendEvent("onShortcut", mapOf("id" to id)) }
      appContext.currentActivity?.let { AppShortcutCenter.install(it) }
    }

    // A new activity (after the system recreated it) gets its window wrapped too.
    OnActivityEntersForeground {
      appContext.currentActivity?.let { AppShortcutCenter.install(it) }
    }

    OnDestroy {
      AppShortcutCenter.emit = null
      AppShortcutCenter.shortcuts = emptyList()
    }

    Function("setShortcuts") { shortcuts: List<AppShortcutRecord> ->
      AppShortcutCenter.shortcuts = shortcuts
      appContext.currentActivity?.let { AppShortcutCenter.install(it) }
    }

    View(ComposerKeysView::class) {
      Events("onSubmit")
    }
  }
}
