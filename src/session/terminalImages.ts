import { TERMINAL_IMAGE_MAX_BYTES, terminalImageName, terminalImageNeedsPng } from '@todex/protocol/terminalText';
import { t } from '../i18n';
import { uploadPromptFile, type AttachmentSource, type UploadApi } from './uploads';

/**
 * Stores images for a terminal on the backend machine (`PUT /v2/uploads`)
 * and returns their absolute paths, in order, for the terminal to paste:
 * agent CLIs (Claude Code, Codex) attach pasted image paths. Ported from the
 * desktop's `uploadTerminalImages` (`session/terminalImagePaste.ts`) for
 * shells on the backend machine. The phone's photo picker and clipboard
 * hand over JPEG or PNG; a format the agents cannot read is refused rather
 * than converted, and SSH hosts' SFTP uploads are not ported.
 */
export async function uploadTerminalImages(api: UploadApi, sources: readonly AttachmentSource[], when = new Date()): Promise<string[]> {
  for (const source of sources) {
    if (source.size > TERMINAL_IMAGE_MAX_BYTES) throw new Error(t('xterm.imageTooLarge', { name: source.name || t('xterm.image') }));
    if (terminalImageNeedsPng(source.mimeType)) throw new Error(t('xterm.imageConvertFailed'));
  }
  const paths: string[] = [];
  for (const [index, source] of sources.entries()) {
    const stored = await uploadPromptFile(api, { ...source, name: terminalImageName(source.mimeType, when, index) });
    paths.push(stored.path);
  }
  return paths;
}

/** The pasted text for uploaded image paths: one paste, the paths apart, as a shell and the agents read them. */
export function terminalImagePaste(paths: readonly string[]): string {
  return paths.join(' ');
}
