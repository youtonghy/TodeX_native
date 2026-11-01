import ExpoModulesCore
import UIKit

/// Wraps the chat composer's text input. With a hardware keyboard, Return
/// without modifiers asks to send (`onSubmit`); Shift+Return, and Return on
/// the on-screen keyboard, insert a newline as usual. The key command sits
/// in the responder chain above the focused text view and steps aside while
/// an input method composes (marked text), so Return still commits a pinyin
/// candidate.
class ComposerKeysView: ExpoView {
  let onSubmit = EventDispatcher()

  private lazy var returnCommand: UIKeyCommand = {
    let command = UIKeyCommand(input: "\r", modifierFlags: [], action: #selector(submitFromKeyboard))
    command.wantsPriorityOverSystemBehavior = true
    return command
  }()

  override var keyCommands: [UIKeyCommand]? {
    return [returnCommand]
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(submitFromKeyboard) {
      guard let input = focusedTextInput() else { return false }
      return input.markedTextRange == nil
    }
    return super.canPerformAction(action, withSender: sender)
  }

  @objc private func submitFromKeyboard() {
    onSubmit()
  }

  /// The text input inside this view that has the keyboard focus.
  private func focusedTextInput() -> UITextInput? {
    var pending: [UIView] = [self]
    while let view = pending.popLast() {
      if view.isFirstResponder, let input = view as? UITextInput { return input }
      pending.append(contentsOf: view.subviews)
    }
    return nil
  }
}
