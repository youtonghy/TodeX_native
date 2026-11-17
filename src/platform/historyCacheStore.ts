import { Directory, File, Paths } from 'expo-file-system';
import type { HistoryCacheFiles } from '../session/historyCache';

// The history cache's files (session/historyCache.ts decides what they hold:
// ciphertext as the backend sent it, never plaintext). They live in the
// app's cache directory, which system backups leave out and the OS may empty
// when space runs low; the cache then fills again from the backend.

const ROOT = 'history-cache';

const segments = (path: string) => path.split('/').filter(Boolean);

function fileAt(path: string): File {
  return new File(Paths.cache, ROOT, ...segments(path));
}

function directoryAt(path: string): Directory {
  return new Directory(Paths.cache, ROOT, ...segments(path));
}

export const historyCacheFiles: HistoryCacheFiles = {
  async read(path) {
    const file = fileAt(path);
    return file.exists ? file.text() : null;
  },
  async write(path, text) {
    const file = fileAt(path);
    if (!file.exists) file.create({ intermediates: true });
    await file.write(text);
  },
  async remove(path) {
    const file = fileAt(path);
    if (file.exists) {
      file.delete();
      return;
    }
    const directory = directoryAt(path);
    if (directory.exists) directory.delete();
  },
};
