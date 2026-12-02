import { router, useSegments, type Href } from 'expo-router';
import { useEffect } from 'react';
import { translate, useLocale } from '../../i18n';
import { onHardwareShortcut, setHardwareShortcuts, usesWebKeys, type HardwareShortcut } from '../../platform/hardwareShortcuts';
import { useFeatureModes } from '../../session/preferences';
import { shortcutCombo, shortcutTitle, shortcuts, useShortcuts } from '../../session/shortcuts';
import { useStore } from '../../session/store';
import { useHasBackendsOrGroups } from '../../session/useMeshGroups';

/** Hands the live shortcuts, titled in the current language, to the keyboard, and the keys pressed back to their handlers. */
function KeyboardBridge() {
  const locale = useLocale();
  const active = useStore(shortcuts.active);
  useEffect(() => {
    setHardwareShortcuts(active.flatMap((id): HardwareShortcut[] => {
      const combo = shortcutCombo(id, usesWebKeys);
      return combo ? [{ id, combo, title: shortcutTitle(id, (key, params) => translate(locale, key, params)) }] : [];
    }));
  }, [active, locale]);
  useEffect(() => onHardwareShortcut((id) => { shortcuts.dispatch(id); }), []);
  return null;
}

/**
 * The shortcuts that open app pages from anywhere (the desktop's `App.tsx`
 * handlers): a new conversation or workspace, and the plan and terminal
 * pages unless Settings → Features turned them off. Screens add their own
 * (the conversation list's search, the sidebar, the chat's workbench and Git menu).
 */
function PageShortcuts() {
  const hasAny = useHasBackendsOrGroups();
  const modes = useFeatureModes();
  const top = useSegments()[0];
  const open = (segment: string, href: Href) => () => {
    if (top !== segment) router.push(href);
  };
  useShortcuts({
    newConversation: open('new', '/new'),
    newWorkspace: () => router.push('/workspaces/edit'),
    kanban: modes.kanban === 'off' ? undefined : open('kanban', '/kanban'),
    sshTerminal: modes.terminal === 'off' ? undefined : open('terminal', '/terminal'),
  }, hasAny);
  return null;
}

/** App-level hardware keyboard shortcuts (iPad, tablets and the web with a keyboard); mounted once inside the navigator. */
export function AppShortcuts() {
  return (
    <>
      <KeyboardBridge />
      <PageShortcuts />
    </>
  );
}
