/**
 * The Browser tab's element picker, ported from the desktop's `pickerScript`
 * (`src/main/previewViews.ts`) for touch: a tap selects the element under the
 * finger instead of clicking it, and reports its tag, id and text through
 * `window.ReactNativeWebView.postMessage`. The desktop runs it in an isolated
 * world; a WebView has none, so the page could post the same message itself:
 * the pane only listens while the picker is on, and the text only goes into
 * the composer's draft, never sent by itself.
 */

export const PICKED_MESSAGE = 'todex-picked';

export type PickedElement = { tag: string; id: string; text: string };

/** Starts the picker (`colors` set) or stops it (`null`); `injectJavaScript` input. */
export function pickerScript(colors: { hover: string; selected: string } | null): string {
  if (!colors) return 'window.__todexPicker && window.__todexPicker.stop(); true;';
  return `(() => {
  if (window.__todexPicker) window.__todexPicker.stop();
  const doc = document;
  const overlay = (color) => {
    const node = doc.createElement('div');
    node.setAttribute('aria-hidden', 'true');
    Object.assign(node.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483647', border: '2px solid ' + color, boxSizing: 'border-box', display: 'none' });
    doc.documentElement.appendChild(node);
    return node;
  };
  const hover = overlay(${JSON.stringify(colors.hover)});
  const chosen = overlay(${JSON.stringify(colors.selected)});
  let hovered = null, selected = null;
  const place = (node, element) => {
    if (!element || !element.isConnected) { node.style.display = 'none'; return; }
    const r = element.getBoundingClientRect();
    Object.assign(node.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  };
  const isElement = (value) => value instanceof HTMLElement;
  const touch = (event) => {
    const point = event.touches && event.touches[0];
    const element = point ? doc.elementFromPoint(point.clientX, point.clientY) : null;
    hovered = isElement(element) ? element : null;
    place(hover, hovered === selected ? null : hovered);
  };
  const click = (event) => {
    event.preventDefault(); event.stopPropagation();
    if (!isElement(event.target)) return;
    selected = event.target;
    place(chosen, selected); place(hover, null);
    const text = (selected.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 160);
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: ${JSON.stringify(PICKED_MESSAGE)}, tag: selected.tagName.toLowerCase(), id: selected.id || '', text }));
  };
  const reposition = () => { place(hover, hovered === selected ? null : hovered); place(chosen, selected); };
  doc.addEventListener('touchstart', touch, { capture: true, passive: true });
  doc.addEventListener('click', click, true);
  doc.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', reposition);
  window.__todexPicker = { stop() {
    doc.removeEventListener('touchstart', touch, true);
    doc.removeEventListener('click', click, true);
    doc.removeEventListener('scroll', reposition, true);
    window.removeEventListener('resize', reposition);
    hover.remove(); chosen.remove();
    delete window.__todexPicker;
  } };
})(); true;`;
}

/** A picker message from the page; null for anything else (or malformed). */
export function parsePickedMessage(data: string): PickedElement | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || !('type' in value) || value.type !== PICKED_MESSAGE) return null;
  const field = (name: string, limit: number) => {
    const raw = name in value ? Reflect.get(value, name) : '';
    return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
  };
  const tag = field('tag', 40);
  if (!/^[a-z][a-z0-9-]*$/.test(tag)) return null;
  return { tag, id: field('id', 120), text: field('text', 160) };
}
