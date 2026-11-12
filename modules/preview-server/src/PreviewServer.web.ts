import type { PreviewServerNative } from './types';

/** A web page cannot listen on a port: the Browser tab is hidden on web. */
export const PreviewServer: PreviewServerNative | null = null;
