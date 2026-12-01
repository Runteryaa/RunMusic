/**
 * Otomatik (salt okunur) çalma listeleri — SAF katman.
 *
 * NEDEN TÜRETİLMİŞ: bu listeler dinleme verisinden her açılışta yeniden
 * hesaplanır. Kalıcı `playlists` dizisine yazılsalardı:
 *   • `mostRecentPlaylist` hızlı ekleme hedefi olarak onları seçerdi,
 *   • `isTrackInAnyPlaylist` / oynatıcıdaki kalp düğmesi yanlış sonuç verirdi,
 *   • "tek liste = Beğenilenler" varsayımı bozulurdu,
 *   • kullanıcı ekleme menüsünde düzenlenemez listeler görürdü.
 * Bu yüzden burada yalnızca parça kimlikleri üretilir; hiçbir şey persist
 * edilmez. `playlists` üzerindeki tüm mevcut mantık dokunulmadan çalışır.
 *
 * Dosya native/React bağımlılığı import ETMEZ (bkz. scripts/verify-smart-playlists.ts).
 */

export const SMART_PLAYLIST_IDS = {
  topTracks: 'smart-top-tracks',
  topArtists: 'smart-top-artists',
  discover: 'smart-discover',
} as const;

export type SmartPlaylistKind = 'top-tracks' | 'top-artists' | 'discover';

export interface SmartPlaylist {
  id: string;
  kind: SmartPlaylistKind;
  /** Gösterime hazır parça kimlikleri (liste sırasıyla). */
  trackIds: string[];
}

export interface SmartTrackInput {
  id: string;
  title: string;
  artist: string;
  /** Bu parçanın toplam dinlenme sayısı (istatistik veritabanından). */
  playCount: number;
}

/** Tek bir otomatik listede gösterilecek en fazla parça. */
export const SMART_MAX_TRACKS = 60;

/** "En çok dinlenenler" listesinin görünmesi için gereken en az parça. */
const MIN_TOP_TRACKS = 5;
/** "Hiç dinlemediklerin" listesinin görünmesi için gereken en az parça. */
const MIN_DISCOVER = 5;
/** Sanatçı mixinde kullanılacak en fazla sanatçı. */
const ARTIST_MIX_ARTISTS = 5;
/** Sanatçı mixinde her sanatçıdan en fazla parça. */
const ARTIST_MIX_PER_ARTIST = 8;

const SMART_ID_SET: ReadonlySet<string> = new Set(Object.values(SMART_PLAYLIST_IDS));

/** Verilen kimlik otomatik (salt okunur) bir listeye mi ait? */
export function isSmartPlaylistId(id: string | null | undefined): boolean {
  if (typeof id !== 'string') return false;
  return SMART_ID_SET.has(id);
}

/** Otomatik listelerin kimlikleri (kalıcı listelerle çakışmaması için ayrı). */
export function smartPlaylistIds(): string[] {
  return Object.values(SMART_PLAYLIST_IDS);
}

function artistKey(artist: string): string {
  return (artist || '').trim().toLocaleLowerCase('tr');
}

/**
 * Kimliğe bağlı, kararlı bir sıra üretir.
 *
 * "Hiç dinlemediklerin" listesi her açılışta aynı sırayı göstermeli ama
 * kütüphane alfabetik sırası gibi öngörülebilir de olmamalı. Basit bir hash
 * yeterli: ekstra bağımlılık yok, sonuç deterministik.
 */
function stableHash(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** "En çok dinlenen şarkılar": dinlenme sayısına göre azalan sıra. */
function buildTopTracks(tracks: SmartTrackInput[]): string[] {
  const played = tracks
    .filter((track) => track.playCount > 0)
    .slice()
    .sort((a, b) => b.playCount - a.playCount);
  if (played.length < MIN_TOP_TRACKS) return [];
  return played.slice(0, SMART_MAX_TRACKS).map((track) => track.id);
}

/**
 * "En çok dinlenen sanatçılar mixi": sanatçı toplamlarına göre ilk birkaç
 * sanatçıdan en çok çalınan parçalar alınır ve sırayla harmanlanır.
 *
 * Harmanlama tek sanatçının 8 şarkısının arka arkaya gelmesini engeller;
 * "mix" hissi buradan geliyor.
 */
function buildTopArtistsMix(tracks: SmartTrackInput[]): string[] {
  const byArtist = new Map<string, { total: number; tracks: SmartTrackInput[] }>();
  for (const track of tracks) {
    const key = artistKey(track.artist);
    if (!key) continue;
    const bucket = byArtist.get(key) ?? { total: 0, tracks: [] };
    bucket.total += Math.max(0, track.playCount);
    bucket.tracks.push(track);
    byArtist.set(key, bucket);
  }

  const artists = Array.from(byArtist.values())
    .filter((bucket) => bucket.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, ARTIST_MIX_ARTISTS);

  // Tek sanatçıyla "mix" olmaz.
  if (artists.length < 2) return [];

  const picks = artists.map((bucket) =>
    bucket.tracks
      .slice()
      .sort((a, b) => b.playCount - a.playCount)
      .slice(0, ARTIST_MIX_PER_ARTIST)
  );

  const result: string[] = [];
  const seen = new Set<string>();
  const maxLength = Math.max(...picks.map((list) => list.length));
  for (let index = 0; index < maxLength; index++) {
    for (const list of picks) {
      const track = list[index];
      if (!track || seen.has(track.id)) continue;
      seen.add(track.id);
      result.push(track.id);
      if (result.length >= SMART_MAX_TRACKS) return result;
    }
  }
  return result;
}

/** "Hiç dinlemediklerin mixi": henüz hiç çalınmamış parçalar, kararlı karışık sırada. */
function buildDiscoverMix(tracks: SmartTrackInput[]): string[] {
  const unplayed = tracks.filter((track) => track.playCount <= 0);
  if (unplayed.length < MIN_DISCOVER) return [];
  return unplayed
    .slice()
    .sort((a, b) => stableHash(a.id) - stableHash(b.id))
    .slice(0, SMART_MAX_TRACKS)
    .map((track) => track.id);
}

/**
 * Tüm otomatik listeleri üretir. Boş kalan listeler döndürülmez; böylece
 * veri yetersizken arayüzde boş kart görünmez.
 */
export function buildSmartPlaylists(tracks: SmartTrackInput[]): SmartPlaylist[] {
  const safeTracks = Array.isArray(tracks)
    ? tracks.filter(
        (track): track is SmartTrackInput =>
          !!track &&
          typeof track.id === 'string' &&
          track.id.length > 0 &&
          typeof track.playCount === 'number' &&
          Number.isFinite(track.playCount)
      )
    : [];

  const playlists: SmartPlaylist[] = [];

  const topTracks = buildTopTracks(safeTracks);
  if (topTracks.length > 0) {
    playlists.push({ id: SMART_PLAYLIST_IDS.topTracks, kind: 'top-tracks', trackIds: topTracks });
  }

  const topArtists = buildTopArtistsMix(safeTracks);
  if (topArtists.length > 0) {
    playlists.push({
      id: SMART_PLAYLIST_IDS.topArtists,
      kind: 'top-artists',
      trackIds: topArtists,
    });
  }

  const discover = buildDiscoverMix(safeTracks);
  if (discover.length > 0) {
    playlists.push({ id: SMART_PLAYLIST_IDS.discover, kind: 'discover', trackIds: discover });
  }

  return playlists;
}

/** Kimliğe göre otomatik liste bulur (yoksa `null`). */
export function findSmartPlaylist(
  playlists: SmartPlaylist[],
  id: string | null | undefined
): SmartPlaylist | null {
  if (!Array.isArray(playlists) || !id) return null;
  return playlists.find((playlist) => playlist.id === id) ?? null;
}
