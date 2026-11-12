import * as DocumentPicker from 'expo-document-picker';
import { Share } from 'react-native';

/** A text file the user picks (a JSON export; any type is offered, the content is checked after); null when cancelled. Read with `fetch`, which takes the cached file's URI. */
export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, base64: false });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  const response = await fetch(asset.uri);
  return { name: asset.name, text: await response.text() };
}

/** Hands text to the system share sheet; true when the user shared it (Android cannot tell, and reports shared). */
export async function shareText(text: string, title: string): Promise<boolean> {
  const result = await Share.share({ message: text, title }, { subject: title, dialogTitle: title });
  return result.action === Share.sharedAction;
}
