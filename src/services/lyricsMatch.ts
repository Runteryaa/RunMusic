/**
 * Söz eşleştirmesinde kullanılan süre karşılaştırması.
 *
 * NEDEN AYRI MODÜL: `lrcRed` (arama) ve `lyricsService` (sıralama) aynı kuralı
 * uygulamak zorunda. Kural iki dosyaya kopyalanınca biri güncellenip diğeri
 * unutuluyordu; otomatik arama "aynı adlı yabancı şarkının" sözünü bu yüzden
 * getiriyordu. Modül saf: native/React bağımlılığı yok, Node'da test edilir.
 */

/** Süreleri "aynı kayıt" sayan tolerans (saniye). */
export const DURATION_TOLERANCE_SECONDS = 3;

/**
 * Bunun üzerindeki süre farkı, kaydın başka bir şarkı olduğunu gösterir.
 *
 * Aynı adı taşıyan farklı sanatçıların kayıtları neredeyse hiçbir zaman aynı
 * uzunlukta olmaz. Bu yüzden fark bu eşiği aştığında aday tümüyle elenir;
 * yalnızca puanı düşürülseydi hece senkronlu yanlış kayıt, sıralamada öne
 * geçmeye devam ediyordu.
 */
export const DURATION_MISMATCH_SECONDS = 12;

/** İki süreden biri bilinmiyorsa karar verilemez; eşleşme sayılır. */
export function isDurationMismatch(
  expected?: number | null,
  candidate?: number | null
): boolean {
  if (typeof expected !== 'number' || typeof candidate !== 'number') return false;
  if (!Number.isFinite(expected) || !Number.isFinite(candidate)) return false;
  if (expected <= 0 || candidate <= 0) return false;
  return Math.abs(expected - candidate) > DURATION_MISMATCH_SECONDS;
}

/**
 * Süre uyumu (0..1). Bilinmeyen sürelerde nötr 0.8 döner; böylece süre
 * bilgisi olmayan kütüphanelerde eşleştirme yalnızca ad/sanatçıya dayanır.
 */
export function durationSimilarity(
  expected?: number | null,
  candidate?: number | null
): number {
  if (typeof expected !== 'number' || typeof candidate !== 'number') return 0.8;
  if (!Number.isFinite(expected) || !Number.isFinite(candidate)) return 0.8;
  if (expected <= 0 || candidate <= 0) return 0.8;
  const delta = Math.abs(expected - candidate);
  if (delta <= DURATION_TOLERANCE_SECONDS) return 1;
  if (delta > DURATION_MISMATCH_SECONDS) return 0;
  return Math.max(0, 1 - delta / 30);
}
