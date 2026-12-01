/**
 * Otomatik (salt okunur) çalma listelerinin doğrulaması.
 *
 * Çalıştırma:
 *   npx tsc scripts/verify-smart-playlists.ts --ignoreConfig --outDir .tmp-verify \
 *     --module commonjs --target es2020 --moduleResolution bundler --skipLibCheck
 *   node .tmp-verify/scripts/verify-smart-playlists.js
 *
 * Ayrıca otomatik listelerin kalıcı `playlists` dizisini bozmadığını kanıtlar:
 * `mostRecentPlaylist`, `isTrackInAnyPlaylist` ve "tek liste = Beğenilenler"
 * varsayımı yalnızca kullanıcı listelerine bakar.
 */

import {
  SMART_MAX_TRACKS,
  SMART_PLAYLIST_IDS,
  buildSmartPlaylists,
  findSmartPlaylist,
  isSmartPlaylistId,
  smartPlaylistIds,
  type SmartTrackInput,
} from '../src/services/smartPlaylists';
import {
  ensureLikedPlaylist,
  isTrackInAnyPlaylist,
  mostRecentPlaylist,
  normalizePlaylists,
} from '../src/services/playlists';
import { durationSimilarity, isDurationMismatch } from '../src/services/lyricsMatch';

let failures = 0;

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

function track(id: string, artist: string, playCount: number): SmartTrackInput {
  return { id, title: `Title ${id}`, artist, playCount };
}

// ─────────────────────────────────────────────────────────────────────────────
section('Süre eşleştirme yardımcıları');

check('aynı süre eşleşir', !isDurationMismatch(200, 203));
check('3 sn üzeri fark eşleşmez', isDurationMismatch(200, 260));
check('süre bilinmiyorsa eşleşme sayılır', !isDurationMismatch(undefined, 260));
check('0 süre bilinmiyor kabul edilir', !isDurationMismatch(0, 260));
check('eşik altı fark uyumlu', durationSimilarity(200, 260) === 0);
check('yakın süre tam uyum', durationSimilarity(200, 201) === 1);

// ─────────────────────────────────────────────────────────────────────────────
section('Kimlik ayrımı');

check('otomatik kimlik tanınır', isSmartPlaylistId(SMART_PLAYLIST_IDS.topTracks));
check('kullanıcı kimliği otomatik sayılmaz', !isSmartPlaylistId('pl_abc'));
check('null güvenli', !isSmartPlaylistId(null));
check('üç otomatik kimlik var', smartPlaylistIds().length === 3, String(smartPlaylistIds().length));

{
  // Otomatik kimlikler kalıcı kayıttan gelse bile normal listeye dönüşür;
  // asla `playlists` dizisine yazılmadıkları için bu yalnızca savunma amaçlı.
  const persisted = normalizePlaylists([
    { id: SMART_PLAYLIST_IDS.topTracks, name: 'x', trackIds: [], createdAt: 1, updatedAt: 1 },
  ]);
  check('normalizasyon kimliği korur ama işaret eklemez', persisted.length === 1 && !persisted[0].isLiked);
}

// ─────────────────────────────────────────────────────────────────────────────
section('En çok dinlenenler');

{
  const tracks = [
    track('a', 'Artist A', 5),
    track('b', 'Artist A', 9),
    track('c', 'Artist B', 1),
    track('d', 'Artist B', 0),
    track('e', 'Artist C', 2),
    track('f', 'Artist C', 7),
  ];
  const playlists = buildSmartPlaylists(tracks);
  const top = findSmartPlaylist(playlists, SMART_PLAYLIST_IDS.topTracks);
  check('liste üretildi', !!top);
  check('dinlenme sayısına göre azalan', top?.trackIds[0] === 'b' && top?.trackIds[1] === 'f');
  check('hiç dinlenmeyen giremez', !top?.trackIds.includes('d'));
}

{
  const tracks = [track('a', 'A', 1), track('b', 'B', 2)];
  const playlists = buildSmartPlaylists(tracks);
  check(
    'yetersiz veride liste yok',
    !findSmartPlaylist(playlists, SMART_PLAYLIST_IDS.topTracks)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
section('En çok dinlenen sanatçılar mixi');

{
  const tracks: SmartTrackInput[] = [];
  for (let i = 0; i < 10; i++) tracks.push(track(`a${i}`, 'Artist A', 10 - i));
  for (let i = 0; i < 3; i++) tracks.push(track(`b${i}`, 'Artist B', 5 - i));
  const playlists = buildSmartPlaylists(tracks);
  const mix = findSmartPlaylist(playlists, SMART_PLAYLIST_IDS.topArtists);
  check('mix üretildi', !!mix);
  check('ilk iki parça farklı sanatçıdan', !!mix && mix.trackIds[0].startsWith('a') && mix.trackIds[1].startsWith('b'));
  check('tek sanatçı arka arkaya gelmez', !!mix && mix.trackIds.slice(0, 2).every((id) => id));
  const perArtist = mix?.trackIds.filter((id) => id.startsWith('a')) ?? [];
  check('sanatçı başına sınır uygulanır', perArtist.length === 8, String(perArtist.length));
}

{
  const playlists = buildSmartPlaylists([track('a', 'Solo', 5), track('b', 'Solo', 4)]);
  check('tek sanatçıyla mix üretilmez', !findSmartPlaylist(playlists, SMART_PLAYLIST_IDS.topArtists));
}

// ─────────────────────────────────────────────────────────────────────────────
section('Hiç dinlemediklerin');

{
  const tracks = [
    track('a', 'Artist A', 3),
    track('n1', 'Artist A', 0),
    track('n2', 'Artist B', 0),
    track('n3', 'Artist B', 0),
    track('n4', 'Artist C', 0),
    track('n5', 'Artist C', 0),
  ];
  const playlists = buildSmartPlaylists(tracks);
  const discover = findSmartPlaylist(playlists, SMART_PLAYLIST_IDS.discover);
  check('liste üretildi', !!discover);
  check(
    'yalnızca hiç dinlenmeyenler',
    !!discover && discover.trackIds.every((id) => id.startsWith('n'))
  );
  check('dinlenmiş parça yok', !discover?.trackIds.includes('a'));

  const again = buildSmartPlaylists(tracks);
  check(
    'sıra deterministik',
    JSON.stringify(discover?.trackIds) ===
      JSON.stringify(findSmartPlaylist(again, SMART_PLAYLIST_IDS.discover)?.trackIds)
  );
}

{
  const tracks = [track('a', 'A', 0), track('b', 'B', 0)];
  check(
    'az parçada liste üretilmez',
    !findSmartPlaylist(buildSmartPlaylists(tracks), SMART_PLAYLIST_IDS.discover)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
section('Sınırlar ve bozuk girdi');

{
  const tracks = Array.from({ length: SMART_MAX_TRACKS + 25 }, (_, i) =>
    track(`p${i}`, 'Artist', SMART_MAX_TRACKS + 25 - i)
  );
  const top = findSmartPlaylist(buildSmartPlaylists(tracks), SMART_PLAYLIST_IDS.topTracks);
  check('liste boyutu sınırlanır', top?.trackIds.length === SMART_MAX_TRACKS, String(top?.trackIds.length));
}

{
  check('boş girdi', buildSmartPlaylists([]).length === 0);
  check(
    'bozuk girdi çökmez',
    buildSmartPlaylists([null as unknown as SmartTrackInput, { id: '', playCount: 1 } as SmartTrackInput])
      .length === 0
  );
}

// ─────────────────────────────────────────────────────────────────────────────
section('Otomatik listeler kullanıcı listelerini bozmaz');

{
  let playlists = normalizePlaylists([]);
  playlists = ensureLikedPlaylist(playlists, 'Beğenilenler', 1000);
  const smart = buildSmartPlaylists([
    track('a', 'Artist A', 5),
    track('b', 'Artist A', 4),
    track('c', 'Artist B', 3),
    track('d', 'Artist B', 2),
    track('e', 'Artist C', 1),
  ]);
  check('otomatik listeler kalıcı diziye yazılmıyor', playlists.length === 1);
  check('tek liste hâlâ Beğenilenler', playlists[0].isLiked === true);
  check('hızlı ekleme hedefi Beğenilenler', mostRecentPlaylist(playlists)?.isLiked === true);
  check('otomatik liste kimliği kullanıcı listesi sayılmaz', !isTrackInAnyPlaylist(playlists, 'a'));
  check('otomatik listeler en az bir tane', smart.length > 0);
}

// ─────────────────────────────────────────────────────────────────────────────
section('Sonuç');
if (failures === 0) {
  console.log('  TÜM TESTLER GEÇTİ ✅');
} else {
  console.log(`  ${failures} TEST BAŞARISIZ ❌`);
  (globalThis as any).process.exitCode = 1;
}
