import * as FileSystem from 'expo-file-system/legacy';

/**
 * Kapak dosyalarının diskte hâlâ var olup olmadığını denetleyen küçük yardımcı.
 *
 * NEDEN: çıkarılan kapaklar `cacheDir/artworks` altında tutulur. Android
 * (özellikle MIUI/HyperOS gibi agresif önbellek temizleyen üreticiler) bu
 * dizini kendiliğinden silebilir. Store'da kalan `file://` yolu geçerli görünür
 * ama dosya yoktur; sonuç: kütüphanede ve oynatıcıda kapak yerine nota simgesi
 * görünür. Yolu kullanmadan önce varlığını ölçmek, bayat yolu sessizce
 * "bilinmiyor" sayıp kapağı yeniden çıkarmayı sağlar.
 */

const LOCAL_FILE_PREFIX = 'file://';

export function isLocalFileUri(uri: string | null | undefined): boolean {
  return typeof uri === 'string' && uri.startsWith(LOCAL_FILE_PREFIX);
}

/**
 * Yerel bir yol gerçekten okunabiliyor mu?
 *
 * Uzak (http/https), data ve content URI'leri burada denetlenmez: onlar başka
 * bir katmanda (ağ / MediaStore) çözülür ve `true` dönmek yanlış negatif
 * üretmez.
 */
export async function localFileExists(uri: string | null | undefined): Promise<boolean> {
  if (!isLocalFileUri(uri)) return true;
  try {
    const info = await FileSystem.getInfoAsync(uri as string);
    return Boolean((info as { exists?: boolean } | null)?.exists);
  } catch {
    return false;
  }
}
