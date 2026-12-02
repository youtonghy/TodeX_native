package expo.modules.composerkeys

import android.app.Activity
import android.view.InputDevice
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.KeyboardShortcutInfo
import android.view.Menu
import android.view.Window
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** One app-level shortcut as JS sends it: Ctrl with `input`, plus Shift and Alt as given. */
class AppShortcutRecord : Record {
  @Field val id: String = ""
  @Field val input: String = ""
  @Field val shift: Boolean = false
  @Field val alt: Boolean = false
  @Field val title: String = ""
}

/**
 * The app-level shortcuts. A key reaches a view only through the focused
 * path, and with nothing focused it goes to the activity alone, so they are
 * taken where the window hands every key event out: its `Window.Callback`,
 * wrapped once by `ShortcutWindowCallback`. Only a hardware keyboard's
 * Ctrl combinations that match a shortcut are taken; the rest pass through.
 */
object AppShortcutCenter {
  @Volatile var shortcuts: List<AppShortcutRecord> = emptyList()
  @Volatile var emit: ((String) -> Unit)? = null

  /** Wraps `activity`'s window callback, once. */
  fun install(activity: Activity) {
    activity.runOnUiThread {
      val window = activity.window ?: return@runOnUiThread
      val callback = window.callback ?: return@runOnUiThread
      if (callback !is ShortcutWindowCallback) window.callback = ShortcutWindowCallback(callback, activity)
    }
  }

  fun match(event: KeyEvent): AppShortcutRecord? {
    if (!event.isCtrlPressed || event.isMetaPressed) return null
    val device = event.device ?: return null
    if (device.isVirtual || (event.source and InputDevice.SOURCE_KEYBOARD) != InputDevice.SOURCE_KEYBOARD) return null
    // The key's own character, without the modifiers held.
    val code = event.getUnicodeChar(0)
    if (code <= 0) return null
    val input = code.toChar().lowercaseChar().toString()
    return shortcuts.firstOrNull { it.input == input && it.shift == event.isShiftPressed && it.alt == event.isAltPressed }
  }
}

class ShortcutWindowCallback(private val base: Window.Callback, private val activity: Activity) : Window.Callback by base {
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val shortcut = AppShortcutCenter.match(event) ?: return base.dispatchKeyEvent(event)
    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) AppShortcutCenter.emit?.invoke(shortcut.id)
    return true
  }

  /** Lists the shortcuts in the system's keyboard shortcuts helper (Meta+/), under the app's name. */
  override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>, menu: Menu?, deviceId: Int) {
    base.onProvideKeyboardShortcuts(data, menu, deviceId)
    val items = AppShortcutCenter.shortcuts.mapNotNull { shortcut ->
      val keyCode = KeyEvent.keyCodeFromString("KEYCODE_${shortcut.input.uppercase()}")
      if (keyCode == KeyEvent.KEYCODE_UNKNOWN) return@mapNotNull null
      var modifiers = KeyEvent.META_CTRL_ON
      if (shortcut.shift) modifiers = modifiers or KeyEvent.META_SHIFT_ON
      if (shortcut.alt) modifiers = modifiers or KeyEvent.META_ALT_ON
      KeyboardShortcutInfo(shortcut.title, keyCode, modifiers)
    }
    if (items.isNotEmpty()) data.add(KeyboardShortcutGroup(activity.applicationInfo.loadLabel(activity.packageManager), items))
  }
}
