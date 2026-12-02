/**
 * Dışa aktarma dosyasının yazılması ve paylaşılması.
 *
 * Format kuralları `playlistExport.ts` içinde (saf); burada yalnızca dosya
 * sistemi ve Android paylaşım menüsü var. `expo-sharing` ve `expo-media-library`
 * gibi modüller isteğe bağlı yüklendiği için Expo Go / eski APK'larda da
 * çökmeden çalışır.
 */

import * as FileSystem from 'expo-file-system/legacy';

import {
  PLAYLIST_EXPORT_MIME,
  buildExportFileName,
  formatPlaylistExport,
  type ExportEntry,
  type PlaylistExportFormat,
} from './playlistExport';

export interface PlaylistExportResult {
  fileUri: string;
  fileName: string;
  /** Sistem paylaşım menüsü açıldıysa true; dosya yine de oluşturulmuştur. */
  shared: boolean;
}

export async function writePlaylistExportFile(
  entries: ExportEntry[],
  format: PlaylistExportFormat
): Promise<{ fileUri: string; fileName: string }> {
  const contents = formatPlaylistExport(entries, format);
  const fileName = buildExportFileName(format);
  const baseDir = FileSystem.cacheDirectory || FileSystem.documentDirectory || '';
  const dir = `${baseDir}exports/`;

  try {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  } catch {
    // Klasör zaten varsa hata verir; yazma adımı asıl belirleyici.
  }

  const fileUri = `${dir}${fileName}`;
  await FileSystem.writeAsStringAsync(fileUri, contents, {
    encoding: FileSystem.EncodingType.UTF8,
  });

  return { fileUri, fileName };
}

/** Dosyayı yazar ve mümkünse paylaşım menüsünü açar. */
export async function sharePlaylistExport(
  entries: ExportEntry[],
  format: PlaylistExportFormat,
  dialogTitle?: string
): Promise<PlaylistExportResult> {
  const { fileUri, fileName } = await writePlaylistExportFile(entries, format);

  try {
    const sharing: any = await import('expo-sharing');
    const isAvailableAsync = sharing?.isAvailableAsync ?? sharing?.default?.isAvailableAsync;
    const shareAsync = sharing?.shareAsync ?? sharing?.default?.shareAsync;
    if (typeof isAvailableAsync === 'function' && typeof shareAsync === 'function') {
      if (await isAvailableAsync()) {
        await shareAsync(fileUri, {
          mimeType: PLAYLIST_EXPORT_MIME[format],
          dialogTitle,
        });
        return { fileUri, fileName, shared: true };
      }
    }
  } catch {
    // Paylaşım yoksa dosya yine de yazıldı; çağıran taraf yolu kullanabilir.
  }

  return { fileUri, fileName, shared: false };
}
