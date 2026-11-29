/**
 * Çalma listesi mantığı — SAF (native bağımlılığı olmayan) katman.
 *
 * Bu dosya AsyncStorage/React Native import ETMEZ; böylece listelerin
 * normalizasyonu, sıralaması ve eşleştirmesi Node üzerinde doğrudan test
 * edilebilir (bkz. scripts/verify-playlists.ts).
 *
 * Tasarım kararı: çalma listeleri YALNIZCA parça kimliklerini saklar. Başlık,
 * sanatçı ve kapak gibi bilgiler her açılışta kütüphaneden yeniden çözülür.
 * Böylece kalıcı kayıt küçük kalır (Android tek-değer sınırı) ve kullanıcı bir
 * parçanın etiketini düzenlediğinde liste otomatik olarak güncel bilgiyi
 * gösterir.
 */

export interface Playlist {
  id: string;
  name: string;
  /** Parçaların kütüphane kimlikleri, çalma sırasına göre. */
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
  /**
   * Varsayılan "Beğenilenler" listesi. Silinemez; oynatıcıdaki kalp düğmesi
   * doğrudan bu listeye ekler/çıkarır. Kullanıcı yalnızca adını değiştirebilir.
   */
  isLiked?: boolean;
}

/** Varsayılan "Beğenilenler" listesinin dillerdeki adı. */
export const LIKED_PLAYLIST_NAMES: Record<'tr' | 'en', string> = {
  tr: 'Beğenilenler',
  en: 'Liked Songs',
};

/** Verilen dil için varsayılan liste adını döner. */
export function likedPlaylistName(language: string | null | undefined): string {
  if (language === 'en') return LIKED_PLAYLIST_NAMES.en;
  if (language === 'tr') return LIKED_PLAYLIST_NAMES.tr;
  // 'system' (veya bilinmeyen): cihaz diline bak. i18n modülü store'u import
  // ettiği için burada yalnızca Intl kullanılır (döngüsel import olmasın).
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || '';
    if (locale.toLowerCase().startsWith('en')) return LIKED_PLAYLIST_NAMES.en;
  } catch {
    // Intl yoksa Türkçe ada düş.
  }
  return LIKED_PLAYLIST_NAMES.tr;
}

/** Varsayılan "Beğenilenler" listesini bulur; yoksa `null` döner. */
export function findLikedPlaylist(playlists: Playlist[]): Playlist | null {
  return playlists.find((playlist) => playlist.isLiked) ?? null;
}

/** Çalma listesi adı için üst sınır (klavye/başlık taşmasını önler). */
export const MAX_PLAYLIST_NAME_LENGTH = 60;

/** Toplam liste sayısı sınırı. Kalıcı kayıt boyutunu öngörülebilir tutar. */
export const MAX_PLAYLISTS = 50;

/** Liste başına parça sınırı. */
export const MAX_PLAYLIST_TRACKS = 500;

/**
 * Görünen adı normalize eder: baştaki/sondaki boşlukları atar, iç boşlukları
 * tek boşluğa indirir ve uzunluğu sınırlar. Boş ad `null` döner.
 */
export function normalizePlaylistName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_PLAYLIST_NAME_LENGTH).trim();
}

/** Kimlik listesini temizler: boşları atar, sırayı koruyarak tekilleştirir. */
export function normalizeTrackIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    if (result.length >= MAX_PLAYLIST_TRACKS) break;
  }
  return result;
}

/**
 * Kalıcı kayıttan gelen listeleri güvenli hale getirir.
 *
 * Eski/bozuk kayıtlar (eksik ad, sayı olmayan zaman damgası, liste olmayan
 * `trackIds`) sessizce düşürülür; geçerli listeler korunur. İdempotenttir.
 */
export function normalizePlaylists(input: unknown): Playlist[] {
  if (!Array.isArray(input)) return [];
  const seenIds = new Set<string>();
  const result: Playlist[] = [];
  let likedSeen = false;

  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id || seenIds.has(id)) continue;
    const name = normalizePlaylistName(entry.name);
    if (!name) continue;
    seenIds.add(id);

    const createdAt =
      typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt)
        ? entry.createdAt
        : 0;
    const updatedAt =
      typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)
        ? entry.updatedAt
        : createdAt;

    // En fazla BİR varsayılan liste olabilir; bozuk/eski kayıttan gelen
    // ikinci "Beğenilenler" işareti normal bir listeye düşer.
    const isLiked = entry.isLiked === true;
    const keepLiked = isLiked && !likedSeen;
    if (keepLiked) likedSeen = true;

    result.push({
      id,
      name,
      trackIds: normalizeTrackIds(entry.trackIds),
      createdAt,
      updatedAt,
      ...(keepLiked ? { isLiked: true } : {}),
    });

    if (result.length >= MAX_PLAYLISTS) break;
  }

  return result;
}

/**
 * Varsayılan "Beğenilenler" listesinin her zaman var olmasını garanti eder.
 *
 * Liste eksikse (ilk kurulum, eski kayıt ya da bozuk veri) en başa eklenir.
 * Mevcut liste korunur; adı kullanıcı tarafından değiştirilmiş olabilir, bu
 * yüzden `name` yalnızca yeni kayıt oluşturulurken kullanılır.
 */
export function ensureLikedPlaylist(
  playlists: Playlist[],
  name: string,
  now: number = Date.now()
): Playlist[] {
  const list = Array.isArray(playlists) ? playlists : [];
  const existing = list.find((playlist) => playlist.isLiked);
  if (existing) {
    // Birden fazla işaret varsa (bozuk kayıt) yalnızca ilkini bırak.
    const hasDuplicate = list.some((playlist) => playlist !== existing && playlist.isLiked);
    if (!hasDuplicate) return list;
    return list.map((playlist) =>
      playlist === existing ? playlist : { ...playlist, isLiked: undefined }
    );
  }

  const id = makePlaylistId(list.map((playlist) => playlist.id), now);
  const liked: Playlist = {
    id,
    name: normalizePlaylistName(name) ?? LIKED_PLAYLIST_NAMES.tr,
    trackIds: [],
    createdAt: now,
    updatedAt: now,
    isLiked: true,
  };
  return [liked, ...list].slice(0, MAX_PLAYLISTS);
}

/**
 * Çakışmayan bir liste kimliği üretir. Rastgelelik enjekte edilebilir; testte
 * deterministik davranış için kullanılır.
 */
export function makePlaylistId(
  existingIds: Iterable<string>,
  now: number = Date.now(),
  random: () => number = Math.random
): string {
  const used = new Set(existingIds);
  const base = `pl_${Math.max(0, Math.floor(now)).toString(36)}`;
  if (!used.has(base)) return base;
  for (let attempt = 0; attempt < 1000; attempt++) {
    const suffix = Math.floor(random() * 0xffffff).toString(36);
    const candidate = `${base}_${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  // Pratikte ulaşılmaz: sayaç tabanlı son çare.
  let counter = 1;
  while (used.has(`${base}_${counter}`)) counter++;
  return `${base}_${counter}`;
}

/**
 * Yeni liste kaydı üretir. Ad geçersizse `null` döner (çağıran kullanıcıya
 * uyarı gösterir).
 */
export function createPlaylistRecord(params: {
  name: unknown;
  id: string;
  now?: number;
}): Playlist | null {
  const name = normalizePlaylistName(params.name);
  if (!name || !params.id) return null;
  const now = params.now ?? Date.now();
  return { id: params.id, name, trackIds: [], createdAt: now, updatedAt: now };
}

/** Listeye parça ekler: mevcut sırayı korur, tekrarları atlar, sınırı uygular. */
export function addTracks(existing: string[], incoming: unknown): string[] {
  const base = normalizeTrackIds(existing);
  const additions = normalizeTrackIds(incoming);
  if (additions.length === 0) return base;

  const present = new Set(base);
  const next = [...base];
  for (const id of additions) {
    if (present.has(id)) continue;
    next.push(id);
    present.add(id);
    if (next.length >= MAX_PLAYLIST_TRACKS) break;
  }
  return next;
}

/** Listedeki bir parçayı kaldırır (yoksa listeyi değiştirmez). */
export function removeTrack(existing: string[], trackId: string): string[] {
  if (!trackId) return normalizeTrackIds(existing);
  return existing.filter((id) => id !== trackId);
}

/** Listedeki birden fazla parçayı tek geçişte kaldırır. */
export function removeTracks(existing: string[], incoming: unknown): string[] {
  const base = normalizeTrackIds(existing);
  const drop = new Set(normalizeTrackIds(incoming));
  if (drop.size === 0) return base;
  return base.filter((id) => !drop.has(id));
}

/**
 * "En son eklenen" liste: en yakın güncellenen liste.
 *
 * Hızlı ekleme (kaydırma kısayolu) bu listeyi hedefler. Liste yoksa `null`.
 */
export function mostRecentPlaylist(playlists: Playlist[]): Playlist | null {
  if (!Array.isArray(playlists) || playlists.length === 0) return null;
  return playlists.reduce((best, current) => {
    if (!best) return current;
    if (current.updatedAt > best.updatedAt) return current;
    if (current.updatedAt === best.updatedAt && current.createdAt > best.createdAt) {
      return current;
    }
    return best;
  }, playlists[0] as Playlist | null);
}

/** Parça kimliklerinin TAMAMI verilen listelerden herhangi birinde mi? */
export function isTrackInAnyPlaylist(
  playlists: Playlist[],
  trackIds: string | string[]
): boolean {
  const ids = Array.isArray(trackIds) ? trackIds : [trackIds];
  if (ids.length === 0) return false;
  return playlists.some((playlist) =>
    ids.every((trackId) => playlist.trackIds.includes(trackId))
  );
}

/**
 * Bir parçayı listede başka bir konuma taşır.
 *
 * Sınır dışı indekslerde ve aynı konuma taşımada liste değişmez; bu sayede
 * "ilk parçayı yukarı taşı" gibi işlemler boş güncelleme yazmaz.
 */
export function moveTrack(existing: string[], from: number, to: number): string[] {
  const ids = [...existing];
  if (!Number.isInteger(from) || !Number.isInteger(to)) return ids;
  if (from < 0 || from >= ids.length) return ids;
  if (to < 0 || to >= ids.length) return ids;
  if (from === to) return ids;
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);
  return ids;
}

export interface PlaylistTrackAvailability {
  /** Cihazda bulunan ve listede kalması gereken kimlikler (liste sırasıyla). */
  available: string[];
  /** Dosyası artık cihazda olmayan/gizlenmiş kimlikler (liste sırasıyla). */
  missing: string[];
}

/**
 * Liste kimliklerini cihazdaki parçalarla eşleştirir.
 *
 * `availableIds` cihazda çalınabilir durumdaki parçaların kimlikleridir.
 * Gizlenen parçalar çağıran tarafından dışarıda bırakılır; böylece "Cihazda
 * yok" etiketi gizlenen parçalar için de tutarlı olur.
 */
export function partitionPlaylistTracks(
  trackIds: string[],
  availableIds: Iterable<string>
): PlaylistTrackAvailability {
  const availableSet = new Set<string>(availableIds);
  const available: string[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const id of trackIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (availableSet.has(id)) available.push(id);
    else missing.push(id);
  }
  return { available, missing };
}

/** Liste özetinde gösterilecek görünen parça sayısı. */
export function playlistTrackCount(playlist: Playlist | null | undefined): number {
  return playlist && Array.isArray(playlist.trackIds) ? playlist.trackIds.length : 0;
}
