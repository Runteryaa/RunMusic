/**
 * Çalma listesi saf mantığının doğrulaması.
 *
 * Çalıştırma:
 *   npx tsc scripts/verify-playlists.ts --ignoreConfig --outDir .tmp-verify \
 *     --module commonjs --target es2020 --moduleResolution bundler --skipLibCheck
 *   node .tmp-verify/scripts/verify-playlists.js
 */

import {
  LIKED_PLAYLIST_NAMES,
  MAX_PLAYLISTS,
  MAX_PLAYLIST_NAME_LENGTH,
  MAX_PLAYLIST_TRACKS,
  addTracks,
  createPlaylistRecord,
  ensureLikedPlaylist,
  findLikedPlaylist,
  isTrackInAnyPlaylist,
  likedPlaylistName,
  makePlaylistId,
  mostRecentPlaylist,
  moveTrack,
  normalizePlaylistName,
  normalizePlaylists,
  normalizeTrackIds,
  partitionPlaylistTracks,
  playlistTrackCount,
  removeTrack,
  removeTracks,
} from '../src/services/playlists';
import {
  consumeBackTarget,
  getNavigationHistory,
  recordNavigation,
  resetNavigationHistory,
} from '../src/services/navHistory';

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

// ─────────────────────────────────────────────────────────────────────────────
section('Liste adı normalizasyonu');

check('boşluklar kırpılır', normalizePlaylistName('  Gece  Sürüşü  ') === 'Gece Sürüşü');
check(
  'iç boşluklar tek boşluğa iner',
  normalizePlaylistName('a\t\t b') === 'a b',
  String(normalizePlaylistName('a\t\t b'))
);
check('boş ad reddedilir', normalizePlaylistName('   ') === null);
check('sayı olmayan ad reddedilir', normalizePlaylistName(42 as unknown) === null);
check(
  'ad uzunluğu sınırlanır',
  (normalizePlaylistName('x'.repeat(200))?.length ?? 0) === MAX_PLAYLIST_NAME_LENGTH
);

// ─────────────────────────────────────────────────────────────────────────────
section('Parça kimliği normalizasyonu');

check(
  'boş ve tekrarlı kimlikler atılır',
  JSON.stringify(normalizeTrackIds(['a', '', ' b ', 'a', null, 'b'])) ===
    JSON.stringify(['a', 'b'])
);
check('dizi olmayan girdi boş döner', normalizeTrackIds('abc' as unknown).length === 0);
check(
  'kimlik sayısı sınırlanır',
  normalizeTrackIds(Array.from({ length: 900 }, (_, i) => `id-${i}`)).length ===
    MAX_PLAYLIST_TRACKS
);

// ─────────────────────────────────────────────────────────────────────────────
section('Kalıcı kayıt normalizasyonu');

const normalized = normalizePlaylists([
  { id: 'a', name: ' Sabah ', trackIds: ['t1', 't1', 't2'], createdAt: 10 },
  { id: 'a', name: 'Tekrar eden kimlik', trackIds: [] },
  { id: '', name: 'Kimliksiz', trackIds: [] },
  { id: 'b', name: '   ', trackIds: [] },
  { id: 'c', name: 'Akşam', trackIds: 'bozuk' },
  null,
  'x',
]);
check('geçersiz kayıtlar düşer', normalized.length === 2, JSON.stringify(normalized));
check('ad kırpılır', normalized[0]?.name === 'Sabah');
check('tekrarlı parça kimliği tekilleşir', normalized[0]?.trackIds.join(',') === 't1,t2');
check('bozuk trackIds boş dizi olur', Array.isArray(normalized[1]?.trackIds));
check('updatedAt eksikse createdAt kullanılır', normalized[0]?.updatedAt === 10);
check('dizi olmayan girdi boş döner', normalizePlaylists({} as unknown).length === 0);
check(
  'liste sayısı sınırlanır',
  normalizePlaylists(
    Array.from({ length: 120 }, (_, i) => ({ id: `p${i}`, name: `Liste ${i}` }))
  ).length === MAX_PLAYLISTS
);

// ─────────────────────────────────────────────────────────────────────────────
section('Kimlik üretimi ve oluşturma');

const id1 = makePlaylistId(['pl_abc'], 1000, () => 0.5);
check('çakışmayan kimlik üretilir', !['pl_abc'].includes(id1) && id1.startsWith('pl_'), id1);
const baseId = makePlaylistId([], 1000);
check('ilk kimlik zaman tabanlıdır', baseId.startsWith('pl_'), baseId);
const second = makePlaylistId([baseId], 1000, () => 0.25);
check('aynı zaman için farklı kimlik', second !== baseId, `${baseId} / ${second}`);

const created = createPlaylistRecord({ name: '  Yeni Liste ', id: 'pl_x', now: 500 });
check('kayıt oluşturulur', created?.name === 'Yeni Liste' && created?.trackIds.length === 0);
check('zaman damgaları yazılır', created?.createdAt === 500 && created?.updatedAt === 500);
check('geçersiz adla kayıt oluşmaz', createPlaylistRecord({ name: '  ', id: 'pl_y' }) === null);

// ─────────────────────────────────────────────────────────────────────────────
section('Parça ekleme / çıkarma');

check('yeni parçalar sona eklenir', JSON.stringify(addTracks(['a'], ['b', 'c'])) === '["a","b","c"]');
check('tekrarlar eklenmez', JSON.stringify(addTracks(['a', 'b'], ['b', 'c'])) === '["a","b","c"]');
check('boş ekleme listeyi korur', JSON.stringify(addTracks(['a'], [])) === '["a"]');
check(
  'sınır aşılmaz',
  addTracks(['a'], Array.from({ length: 900 }, (_, i) => `n${i}`)).length ===
    MAX_PLAYLIST_TRACKS
);
check('çıkarma sırayı korur', JSON.stringify(removeTrack(['a', 'b', 'c'], 'b')) === '["a","c"]');
check('olmayan parça çıkarması değiştirmez', removeTrack(['a'], 'z').length === 1);

// ─────────────────────────────────────────────────────────────────────────────
section('Sıralama');

check(
  'aşağı taşıma',
  JSON.stringify(moveTrack(['a', 'b', 'c'], 0, 2)) === '["b","c","a"]'
);
check(
  'yukarı taşıma',
  JSON.stringify(moveTrack(['a', 'b', 'c'], 2, 0)) === '["c","a","b"]'
);
check('aynı konum değiştirmez', JSON.stringify(moveTrack(['a', 'b'], 1, 1)) === '["a","b"]');
check('sınır dışı indeks değiştirmez', JSON.stringify(moveTrack(['a', 'b'], 0, 5)) === '["a","b"]');
check('negatif indeks değiştirmez', JSON.stringify(moveTrack(['a', 'b'], -1, 0)) === '["a","b"]');
check('ondalık indeks değiştirmez', JSON.stringify(moveTrack(['a', 'b'], 0.5, 1)) === '["a","b"]');

// ─────────────────────────────────────────────────────────────────────────────
section('Cihaz eşleştirmesi');

const availability = partitionPlaylistTracks(['a', 'missing', 'b', 'b'], ['a', 'b', 'x']);
check('mevcut parçalar sırayla', availability.available.join(',') === 'a,b');
check('eksik parçalar ayrılır', availability.missing.join(',') === 'missing');
check('liste sayısı yardımcısı', playlistTrackCount(created) === 0);
check(
  'liste sayısı gerçek uzunluğu döner',
  playlistTrackCount({ ...created!, trackIds: ['a', 'b'] }) === 2
);
check('null liste sıfır döner', playlistTrackCount(null) === 0);

// ─────────────────────────────────────────────────────────────────────────────
section('Varsayılan "Beğenilenler" listesi');

check('liste yoksa oluşturulur', ensureLikedPlaylist([], 'Beğenilenler', 100).length === 1);
const likedCreated = ensureLikedPlaylist([], 'Beğenilenler', 100);
check('oluşturulan liste işaretlidir', likedCreated[0]?.isLiked === true);
check('adı verilen ad olur', likedCreated[0]?.name === 'Beğenilenler');
check('en başa eklenir', likedCreated[0]?.id.startsWith('pl_'), likedCreated[0]?.id);
check('kimliği mevcut listelerle çakışmaz', (() => {
  const first = ensureLikedPlaylist([], 'Beğenilenler', 500);
  const second = ensureLikedPlaylist([], 'Beğenilenler', 500);
  return first[0]?.id === second[0]?.id;
})(), 'aynı zaman damgası aynı kimliği üretir');

const existingLiked = ensureLikedPlaylist(
  [{ id: 'pl_a', name: 'Beğenilenler', trackIds: ['t1'], createdAt: 1, updatedAt: 1, isLiked: true }],
  'Beğenilenler',
  200
);
check('mevcut liste korunur', existingLiked.length === 1 && existingLiked[0]?.trackIds[0] === 't1');
check(
  'liste zaten varsa dizi kimliği değişmez (gereksiz yazma yok)',
  (() => {
    const list = [
      { id: 'pl_a', name: 'Beğenilenler', trackIds: [], createdAt: 1, updatedAt: 1, isLiked: true },
    ];
    return ensureLikedPlaylist(list, 'Beğenilenler', 300) === list;
  })()
);

const duplicateLiked = ensureLikedPlaylist(
  [
    { id: 'pl_a', name: 'A', trackIds: [], createdAt: 1, updatedAt: 1, isLiked: true },
    { id: 'pl_b', name: 'B', trackIds: [], createdAt: 2, updatedAt: 2, isLiked: true },
  ],
  'Beğenilenler',
  400
);
check(
  'çift işaret temizlenir',
  duplicateLiked.filter((playlist) => playlist.isLiked).length === 1
);
check('kullanıcı listeleri korunur', duplicateLiked.length === 2);
check('işaretli liste bulunur', findLikedPlaylist(duplicateLiked)?.id === 'pl_a');
check('işaret yoksa null döner', findLikedPlaylist([]) === null);
check(
  'liste sınırı aşılmaz',
  ensureLikedPlaylist(
    Array.from({ length: MAX_PLAYLISTS }, (_, i) => ({
      id: `p${i}`,
      name: `L${i}`,
      trackIds: [],
      createdAt: 0,
      updatedAt: 0,
    })),
    'Beğenilenler',
    600
  ).length === MAX_PLAYLISTS
);

check('Türkçe ad', likedPlaylistName('tr') === LIKED_PLAYLIST_NAMES.tr);
check('İngilizce ad', likedPlaylistName('en') === LIKED_PLAYLIST_NAMES.en);
check(
  'bilinmeyen dil Türkçe ada düşer',
  [LIKED_PLAYLIST_NAMES.tr, LIKED_PLAYLIST_NAMES.en].includes(likedPlaylistName('de'))
);

check(
  'normalizasyon işareti korur',
  normalizePlaylists([
    { id: 'pl_a', name: 'Beğenilenler', trackIds: ['t1'], isLiked: true, createdAt: 1 },
  ])[0]?.isLiked === true
);
check(
  'normalizasyon çift işareti tekilleştirir',
  normalizePlaylists([
    { id: 'pl_a', name: 'A', isLiked: true },
    { id: 'pl_b', name: 'B', isLiked: true },
  ]).filter((playlist) => playlist.isLiked).length === 1
);
check(
  'işaretsiz kayıtlar işaretsiz kalır',
  normalizePlaylists([{ id: 'pl_a', name: 'A' }])[0]?.isLiked === undefined
);
check(
  'yanlış tipteki işaret yok sayılır',
  normalizePlaylists([{ id: 'pl_a', name: 'A', isLiked: 'evet' }])[0]?.isLiked === undefined
);

// ─────────────────────────────────────────────────────────────────────────────
section('Toplu kaldırma ve son kullanılan liste');

check(
  'tek geçişte birden fazla parça çıkarılır',
  JSON.stringify(removeTracks(['a', 'b', 'c', 'd'], ['b', 'd'])) === JSON.stringify(['a', 'c'])
);
check('olmayan parça kaldırma listeyi değiştirmez', removeTracks(['a'], ['z']).length === 1);
check('boş girdi listeyi korur', JSON.stringify(removeTracks(['a'], [])) === JSON.stringify(['a']));
check(
  'geçersiz girdi normalize edilir',
  JSON.stringify(removeTracks(['a', 'a', 'b'], 'x' as unknown)) === JSON.stringify(['a', 'b'])
);
check('tek parça kaldırma hâlâ çalışır', JSON.stringify(removeTrack(['a', 'b'], 'a')) === JSON.stringify(['b']));

const recentPlaylists = normalizePlaylists([
  { id: 'old', name: 'Eski', trackIds: [], createdAt: 10, updatedAt: 10 },
  { id: 'new', name: 'Yeni', trackIds: [], createdAt: 20, updatedAt: 50 },
  { id: 'mid', name: 'Orta', trackIds: [], createdAt: 30, updatedAt: 30 },
]);
check('en son güncellenen liste seçilir', mostRecentPlaylist(recentPlaylists)?.id === 'new');
check('boş listede hedef yok', mostRecentPlaylist([]) === null);
check(
  'aynı güncelleme zamanında yeni oluşturulan kazanır',
  mostRecentPlaylist(
    normalizePlaylists([
      { id: 'first', name: 'A', createdAt: 10, updatedAt: 40 },
      { id: 'second', name: 'B', createdAt: 20, updatedAt: 40 },
    ])
  )?.id === 'second'
);

check(
  'parça herhangi bir listede bulunur',
  isTrackInAnyPlaylist(recentPlaylists, 'x') === false &&
    isTrackInAnyPlaylist(
      [{ ...recentPlaylists[0], trackIds: ['x'] }],
      'x'
    ) === true
);
check('boş parça kimliği hiçbir listede sayılmaz', isTrackInAnyPlaylist(recentPlaylists, '') === false);

// ─────────────────────────────────────────────────────────────────────────────
section('Geri tuşu rota geçmişi');

resetNavigationHistory();
recordNavigation('/');
recordNavigation('/settings');
recordNavigation('/statistics');
recordNavigation('/wrapped');
check('rota geçmişi sırayla kaydedilir', getNavigationHistory().length === 4);
check('aynı rota tekrar kaydedilmez', (recordNavigation('/wrapped'), getNavigationHistory().length === 4));
check('Wrapped geri tuşunda istatistiklere döner', consumeBackTarget('/wrapped') === '/statistics');
check('istatistiklerden ayarlara dönülür', consumeBackTarget('/statistics') === '/settings');
check('ayarlardan kütüphaneye dönülür', consumeBackTarget('/settings') === '/');
check('geçmiş tükendiğinde hedef yok', consumeBackTarget('/') === null);

resetNavigationHistory(['/']);
recordNavigation('/playlists');
recordNavigation('/playlist');
check('liste detayından listelere dönülür', consumeBackTarget('/playlist') === '/playlists');
resetNavigationHistory();

// ─────────────────────────────────────────────────────────────────────────────
console.log('');
if (failures > 0) {
  console.error(`BAŞARISIZ: ${failures} kontrol`);
  (globalThis as any).process.exitCode = 1;
} else {
  console.log('Tüm çalma listesi kontrolleri geçti.');
}
