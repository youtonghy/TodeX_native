import { router, useSegments, type Href } from 'expo-router';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useWideLayout } from './use-wide-layout';

/**
 * Opens a conversation (or a new one's draft). On a phone it is pushed;
 * in the wide layout the sidebar is the navigation, so it takes the detail pane's
 * place instead of stacking on whatever was open.
 *
 * The function stays the same across navigations (it reads the layout and
 * route when called): the conversation list passes it to every memoized row,
 * and a new one on each push rendered the whole tree during the transition.
 */
export function useOpenDetail(): (href: Href) => void {
  const { wide } = useWideLayout();
  const segments = useSegments();
  const inConversation = segments[0] === 'c';
  const where = useRef({ wide, inConversation });
  useLayoutEffect(() => {
    where.current = { wide, inConversation };
  }, [wide, inConversation]);
  return useCallback((href: Href) => {
    const current = where.current;
    if (!current.wide) {
      router.push(href);
    } else if (current.inConversation) {
      router.replace(href);
    } else {
      if (router.canDismiss()) router.dismissAll();
      router.push(href);
    }
  }, []);
}
