import { useWindowDimensions } from 'react-native';

/**
 * From this window width the app shows the conversation sidebar beside the screen:
 * an iPad, half of a 13" iPad in Split View, and the iPhone Duo unfolded (669 pt
 * wide in portrait). Phones and narrower Split View windows keep one column.
 */
const WIDE_MIN_WIDTH = 640;

export function useWideLayout(): { wide: boolean; sidebarWidth: number } {
  const { width } = useWindowDimensions();
  return { wide: width >= WIDE_MIN_WIDTH, sidebarWidth: width >= 1000 ? 320 : 280 };
}
