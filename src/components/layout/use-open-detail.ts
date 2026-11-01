import { router, useSegments, type Href } from 'expo-router';
import { useCallback } from 'react';
import { useWideLayout } from './use-wide-layout';

/**
 * Opens a conversation (or the new-conversation form). On a phone it is pushed;
 * in the wide layout the sidebar is the navigation, so it takes the detail pane's
 * place instead of stacking on whatever was open.
 */
export function useOpenDetail(): (href: Href) => void {
  const { wide } = useWideLayout();
  const segments = useSegments();
  const inConversation = segments[0] === 'c' || segments[0] === 'new';
  return useCallback((href: Href) => {
    if (!wide) {
      router.push(href);
    } else if (inConversation) {
      router.replace(href);
    } else {
      if (router.canDismiss()) router.dismissAll();
      router.push(href);
    }
  }, [wide, inConversation]);
}
