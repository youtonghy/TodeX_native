package expo.modules.composerkeys

import android.content.Context
import android.view.InputDevice
import android.view.KeyEvent
import android.view.inputmethod.BaseInputConnection
import android.widget.EditText
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Wraps the chat composer's text input. On a hardware keyboard, Enter without
 * modifiers asks to send (`onSubmit`); Shift+Enter, and the soft keyboard's
 * Enter, insert a newline as usual. Enter passes through while an input
 * method composes, so it still commits the candidate.
 */
class ComposerKeysView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onSubmit by EventDispatcher()

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (isPlainHardwareEnter(event)) {
      val input = findFocus() as? EditText
      val text = input?.text
      if (input != null && text != null && BaseInputConnection.getComposingSpanStart(text) == -1) {
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) onSubmit(mapOf<String, Any>())
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  private fun isPlainHardwareEnter(event: KeyEvent): Boolean {
    if (event.keyCode != KeyEvent.KEYCODE_ENTER && event.keyCode != KeyEvent.KEYCODE_NUMPAD_ENTER) return false
    if (event.isShiftPressed || event.isAltPressed || event.isCtrlPressed || event.isMetaPressed) return false
    val device = event.device ?: return false
    return !device.isVirtual && (event.source and InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD
  }
}
