import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.graphics.Region;
import android.os.Build;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction;
import android.view.accessibility.AccessibilityWindowInfo;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Reads the accessibility tree of the screen on an Android device. Each line
 * on stdin is a command, answered with one JSON line, until stdin closes:
 * `read` gives the active window's nodes and the on-screen keyboard's bounds,
 * `set <JSON string>` replaces the focused field's text.
 *
 * It runs from a jar as the shell user (`app_process`), through the same
 * platform class as the `uiautomator` command. That command waits for the
 * screen to be idle and gives up after ten seconds, so it reads nothing while
 * a spinner turns or a reply streams in, and starts a process for every read.
 */
public final class ScreenReader {
  private final JSONArray nodes = new JSONArray();

  public static void main(String[] args) throws Exception {
    Class<?> wrapperClass = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
    Object wrapper = wrapperClass.getConstructor().newInstance();
    wrapperClass.getMethod("connect").invoke(wrapper);
    UiAutomation automation = (UiAutomation) wrapperClass.getMethod("getUiAutomation").invoke(wrapper);
    AccessibilityServiceInfo info = automation.getServiceInfo();
    // Views React Native marks as unimportant still lay out their children's text.
    info.flags |= AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS
        | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
        | AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
    automation.setServiceInfo(info);

    PrintStream out = new PrintStream(System.out, true, "UTF-8");
    out.println("ready");
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    for (String line = in.readLine(); line != null; line = in.readLine()) {
      out.println(line.startsWith("set ") ? set(automation, line.substring(4)) : read(automation));
    }
    wrapperClass.getMethod("disconnect").invoke(wrapper);
    System.exit(0);
  }

  /** `nodes` is empty while there is no active window (between two). */
  private static JSONObject read(UiAutomation automation) throws Exception {
    if (Build.VERSION.SDK_INT >= 34) automation.clearCache();
    AccessibilityNodeInfo root = automation.getRootInActiveWindow();
    ScreenReader reader = new ScreenReader();
    if (root != null) {
      Rect screen = new Rect();
      root.getBoundsInScreen(screen);
      reader.add(root, screen, -1);
    }
    JSONObject answer = new JSONObject().put("nodes", reader.nodes);
    for (AccessibilityWindowInfo window : automation.getWindows()) {
      if (window.getType() != AccessibilityWindowInfo.TYPE_INPUT_METHOD) continue;
      // The window's own bounds can be the whole screen; its touchable region is the keyboard.
      Region region = new Region();
      window.getRegionInScreen(region);
      if (!region.isEmpty()) answer.put("keyboard", bounds(region.getBounds()));
    }
    return answer;
  }

  /** As UI Automator's `setText`: the text changes at once, whatever the keyboard would make of the keys. */
  private static JSONObject set(UiAutomation automation, String json) throws Exception {
    AccessibilityNodeInfo field = automation.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
    Bundle arguments = new Bundle();
    arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, new JSONArray("[" + json + "]").getString(0));
    return new JSONObject().put("done", field != null && field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments));
  }

  private static JSONArray bounds(Rect frame) throws Exception {
    return new JSONArray(new int[] {frame.left, frame.top, frame.right, frame.bottom});
  }

  private void add(AccessibilityNodeInfo node, Rect clip, int parent) throws Exception {
    Rect frame = new Rect();
    node.getBoundsInScreen(frame);
    boolean visible = node.isVisibleToUser();
    // What shows of it: a row half under the edge of its list is tapped in its visible half.
    if (visible && !frame.intersect(clip)) visible = false;

    JSONObject json = new JSONObject();
    json.put("parent", parent);
    json.put("class", text(node.getClassName()));
    json.put("text", text(node.getText()));
    json.put("description", text(node.getContentDescription()));
    json.put("hint", node.isShowingHintText() ? text(node.getText()) : text(node.getHintText()));
    json.put("showsHint", node.isShowingHintText());
    json.put("id", text(node.getViewIdResourceName()));
    json.put("heading", node.isHeading());
    json.put("enabled", node.isEnabled());
    json.put("focused", node.isFocused());
    json.put("checked", node.isChecked());
    json.put("selected", node.isSelected());
    json.put("expanded", node.getActionList().contains(AccessibilityAction.ACTION_COLLAPSE));
    json.put("visible", visible);
    json.put("bounds", bounds(frame));
    int index = nodes.length();
    nodes.put(json);

    Rect inner = node.isScrollable() && visible ? frame : clip;
    for (int i = 0; i < node.getChildCount(); i += 1) {
      // Null when the view went away since its parent was read.
      AccessibilityNodeInfo child = node.getChild(i);
      if (child != null) add(child, inner, index);
    }
  }

  private static String text(CharSequence value) {
    return value == null ? "" : value.toString();
  }
}
