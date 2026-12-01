import { AppState } from 'react-native';

import { useStore } from '../store/useStore';
import { isNetworkAvailable } from './networkAwareFetch';
import {
  createLyricsLookupKey,
  fetchLyricsOnline,
  getLyricsCacheKeys,
  linesHaveWordTiming,
  shouldUpgradeLyrics,
  type LyricsResult,
  type LyricsSourcePreference,
} from './lyricsService';

/**
 * Otomatik söz araması: arka planda önden yükleme ve istek birleştirme.
 *
 * NEDEN: sözler yalnızca söz ekranı açıldığında aranıyordu. Bu ekran bir
 * sağlayıcı yarışı (lrc.red + LRCLIB + gerekirse Genius) yürüttüğü için
 * sonuç birkaç saniye, yavaş bağlantıda 10–15 saniye sonra geliyordu; o ana
 * kadar ekranda yalnızca "sözler aranıyor" dönencesi görünüyor, kullanıcı da
 * bunu "sözler geç renkleniyor" olarak yaşıyordu.
 *
 * Çözüm iki parçalı:
 * 1. Parça çalmaya başladığı **an** (uygulama öndeyken) otomatik arama arka
 *    planda başlatılır; kullanıcı söz ekranını açtığında sözler hazırdır.
 * 2. Aynı parça için eşzamanlı ikinci bir istek (ekran + ön yükleme) ağa
 *    çıkmaz; iki çağrı **aynı** Promise'i paylaşır.
 */

export interface LyricsTarget {
  id?: string;
  url?: string;
  title: string;
  artist?: string;
  rawTitle?: string;
  duration?: number;
}

/** Aynı parça+tercih için uçuşta olan istekler. */
const inFlight = new Map<string, Promise<LyricsResult | null>>();

function targetKey(target: LyricsTarget, preference: LyricsSourcePreference): string {
  // Anahtar, sağlayıcı aramasının kullandığı temiz ad çiftinden üretilir:
  // ön yükleme (kanonik id) ile söz ekranı (yerel track id) farklı id'ler
  // taşısa bile aynı parça aynı isteği paylaşır.
  return `${createLyricsLookupKey(target.title, target.artist || '')}|${preference}`;
}

/** Parçanın önbellekteki sözü (yoksa null). */
export function findLyricsForTarget(target: LyricsTarget): LyricsResult | null {
  return useStore.getState().getLyricsFromCache({
    id: target.id,
    url: target.url,
    title: target.title,
    artist: target.artist,
    rawTitle: target.rawTitle,
  });
}

/** Önbellekteki kayıt kelime senkronu sunuyor mu? */
export function cachedHasWordTiming(entry: LyricsResult | null | undefined): boolean {
  if (!entry) return false;
  if (entry.parsedLines && entry.parsedLines.length > 0) {
    return linesHaveWordTiming(entry.parsedLines);
  }
  return !!entry.hasWordSync;
}

/**
 * Otomatik söz aramasını (tekilleştirilmiş) başlatır.
 *
 * `force` yalnızca kullanıcı elle arama yaptığında kullanılır; otomatik
 * çağrılar her zaman paylaşılan isteği kullanır.
 */
export function fetchLyricsShared(
  target: LyricsTarget,
  preference: LyricsSourcePreference
): Promise<LyricsResult | null> {
  const key = targetKey(target, preference);
  const existing = inFlight.get(key);
  if (existing) return existing;

  if (!isNetworkAvailable()) return Promise.resolve(null);

  const request = fetchLyricsOnline(
    target.title,
    target.artist || '',
    preference,
    target.duration
  )
    .catch(() => null)
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, request);
  return request;
}

/** Arka plan sonucunu önbelleğe yazar; daha iyi bir kayıt varsa dokunmaz. */
function storeFetchedLyrics(
  target: LyricsTarget,
  result: LyricsResult,
  preference: LyricsSourcePreference
): void {
  const state = useStore.getState();
  const existing = findLyricsForTarget(target);

  if (existing && existing.isUserSelected) return;
  if (
    existing &&
    !shouldUpgradeLyrics(existing, result, preference === 'lrclib_first', {
      title: target.title,
      artist: target.artist || '',
    })
  ) {
    return;
  }

  const keys = getLyricsCacheKeys({
    id: target.id,
    url: target.url,
    title: target.title,
    artist: target.artist,
    rawTitle: target.rawTitle,
  });
  const saveId = target.id || target.url || target.title;
  state.setLyrics(saveId, { ...result, selectedCandidateId: result.id }, keys);
}

/**
 * Parça çalmaya başladığında çağrılır: sözleri arka planda hazırlar.
 *
 * Ağ, pil ve veri tasarrufu için:
 * - yalnızca uygulama öndeyken,
 * - yalnızca otomatik söz araması açıksa,
 * - yalnızca kayıt yoksa ya da kayıt kelime senkronu sunmuyorsa çalışır.
 * Kullanıcının elle seçtiği söz asla yeniden aranmaz.
 */
export function prefetchLyricsForTrack(target: LyricsTarget): void {
  const state = useStore.getState();
  if (!state.preferences.autoFetchLyrics) return;
  if (AppState.currentState !== 'active') return;
  if (!isNetworkAvailable()) return;

  const existing = findLyricsForTarget(target);
  if (existing) {
    if (existing.isUserSelected) return;
    // Kelime senkronu zaten varsa daha iyisini aramanın anlamı yok.
    if (cachedHasWordTiming(existing)) return;
  }

  const preference = state.preferences.lyricsSourcePreference;
  void fetchLyricsShared(target, preference)
    .then((result) => {
      if (!result) return;
      storeFetchedLyrics(target, result, preference);
    })
    .catch(() => {
      // Arka plan işi: sessizce vazgeç, söz ekranı yine kendi aramasını yapar.
    });
}
