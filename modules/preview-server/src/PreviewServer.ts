import { requireOptionalNativeModule } from 'expo';
import type { PreviewServerNative } from './types';

/** Null in a build made before this module was added: the Browser tab is then hidden. */
export const PreviewServer: PreviewServerNative | null = requireOptionalNativeModule<PreviewServerNative>('PreviewServer');
