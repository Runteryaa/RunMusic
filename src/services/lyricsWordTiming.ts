import type { LyricLine } from './lyricsTypes';

/**
 * İki kelimenin başlangıç zamanı arasında "gerçekten ayrı" sayılan en küçük
 * fark (saniye). Aynı ana denk gelen zamanlar tek bir zamanlama sayılır.
 */
const MIN_WORD_TIME_GAP = 0.02;

/**
 * Bir satır gerçekten kelime (hece) zamanlaması taşıyor mu?
 *
 * NEDEN GEREKLİ: lrc.red `lrc:timing="Line"` belgeleri bütün satırı TEK bir
 * zamanlı `<span>` içine alır. Parser bu span'ı kelimelere böldüğünde her
 * kelime aynı başlangıç zamanını alır. Eskiden yalnızca "words dizisi var mı"
 * diye bakıldığı için bu satırlar yanlışlıkla "Word Sync" olarak
 * etiketleniyor ve sıralamada hece senkronlu sonuçların önüne geçiyordu.
 *
 * Gerçek kelime senkronunda kelimelerin başlangıçları birbirinden farklıdır
 * (en az iki farklı zaman). Tek zamanlı satırlar düz "Sync" sayılır.
 */
export function lineHasWordTiming(line: LyricLine | null | undefined): boolean {
  const words = line?.words;
  if (!words || words.length < 2) return false;
  const first = words[0].time;
  for (let i = 1; i < words.length; i++) {
    if (Math.abs(words[i].time - first) >= MIN_WORD_TIME_GAP) return true;
  }
  return false;
}

/** Verilen satırlardan en az biri gerçek kelime zamanlaması taşıyor mu? */
export function linesHaveWordTiming(lines: LyricLine[] | null | undefined): boolean {
  if (!Array.isArray(lines) || lines.length === 0) return false;
  return lines.some((line) => lineHasWordTiming(line));
}
