/**
 * Kütüphaneyi playlist olarak dışa aktarma mantığının doğrulaması.
 *
 * Çalıştırma:
 *   npx tsc scripts/verify-playlist-export.ts --ignoreConfig --outDir .tmp-verify \
 *     --module commonjs --target es2020 --moduleResolution bundler --skipLibCheck
 *   node .tmp-verify/scripts/verify-playlist-export.js
 */

import {
  buildExportEntries,
  buildExportFileName,
  formatCsv,
  formatM3U8,
  formatPlaylistExport,
  formatTxt,
  type ExportEntry,
  type ExportSourceTrack,
} from '../src/services/playlistExport';

let failures = 0;

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function track(partial: Partial<ExportSourceTrack> & { id: string }): ExportSourceTrack {
  return {
    uri: `file:///music/${partial.id}.mp3`,
    filename: `${partial.id}.mp3`,
    duration: 180,
    ...partial,
  };
}

console.log('Kütüphane çözümlemesi');

const plain = buildExportEntries([
  track({ id: 'a', filename: 'Sezen Aksu - Hadi Bakalım.mp3' }),
  track({ id: 'b', filename: 'Barış Manço - Gülpembe.mp3' }),
]);
check('kütüphane sırası korunur', plain.length === 2, `uzunluk=${plain.length}`);
check('dosya adından başlık çözümlenir', plain[0].title === 'Hadi Bakalım', plain[0].title);
check('dosya adından sanatçı çözümlenir', plain[0].artist === 'Sezen Aksu', plain[0].artist);

console.log('\nKullanıcı düzenlemesi ve temizlik');

const edited = buildExportEntries(
  [track({ id: 'e1', filename: 'ham-dosya.mp3', duration: 199.6 })],
  {
    e1: { title: 'Düzenlenmiş', artist: 'Düzenleyen', album: '  Albüm   Adı  ' },
  }
);
check('düzenlenmiş başlık korunur', edited[0].title === 'Düzenlenmiş');
check('düzenlenmiş sanatçı korunur', edited[0].artist === 'Düzenleyen');
check('albüm boşlukları sadeleşir', edited[0].album === 'Albüm Adı');

const cleaned = buildExportEntries([
  track({
    id: 'clean',
    filename: 'Sezen Aksu - Hadi Bakalım (Official Video).mp3',
  }),
]);
check('video sonekleri temizlenir', cleaned[0].title === 'Hadi Bakalım', cleaned[0].title);

const byUri = buildExportEntries([track({ id: 'u1', uri: 'file:///x/y.mp3' })], {
  'file:///x/y.mp3': { album: 'Uri Albüm' },
});
check('uri anahtarından metadata okunur', byUri[0].album === 'Uri Albüm');

console.log('\nTekilleştirme');

const dupes = buildExportEntries([
  track({ id: 'd1', filename: 'Sanatçı - Aynı Şarkı.mp3' }),
  track({ id: 'd2', filename: 'SANATÇI - aynı şarkı.mp3' }),
  track({ id: 'd3', filename: 'Sanatçı - Farklı.mp3' }),
]);
check('aynı sanatçı + şarkı tek kez', dupes.length === 2, `uzunluk=${dupes.length}`);
check('ilk kopya korunur', dupes[0].title === 'Aynı Şarkı', dupes[0].title);

console.log('\nSüre');

const durations = buildExportEntries([
  track({ id: 'du1', filename: 'A - Bir.mp3', duration: 199.6 }),
  track({ id: 'du2', filename: 'A - İki.mp3', duration: 0 }),
  track({ id: 'du3', filename: 'A - Üç.mp3', duration: undefined }),
]);
check('süre saniyeye yuvarlanır', durations[0].duration === 200);
check('sıfır süre bilinmiyor sayılır', durations[1].duration === undefined);
check('süre yoksa undefined', durations[2].duration === undefined);

console.log('\nCSV');

const csvEntry: ExportEntry = {
  title: 'Virgüllü, "Tırnaklı"',
  artist: 'Satır\nSonu',
  album: 'Albüm',
  duration: 61,
};
const csv = formatCsv([csvEntry]);
check('UTF-8 BOM ile başlar', csv.startsWith('\ufeff'));
const csvSimple = formatCsv([
  { title: 'Bir', artist: 'A' },
  { title: 'İki', artist: 'B' },
]);
check(
  'satır ayırıcı CRLF',
  csvSimple.includes('\r\n') && !/[^\r]\n/.test(csvSimple),
  JSON.stringify(csvSimple)
);
check('virgül alanı tırnaklanır', csv.includes('"Virgüllü, ""Tırnaklı"""'));
check('satır sonu tırnaklanır', csv.includes('"Satır\nSonu"'));
check('başlık satırı var', csv.slice(1).startsWith('Title,Artist,Album,Duration (s)'));
check('albüm boşsa boş alan', formatCsv([{ title: 'T', artist: 'A' }]).includes('T,A,,'));
check('süre yoksa boş alan', formatCsv([{ title: 'T', artist: 'A' }]).trimEnd().endsWith('T,A,,'));

console.log('\nTXT');

const txt = formatTxt([
  { title: 'Bir', artist: 'A' },
  { title: 'İki\nSatır', artist: 'B' },
]);
check('satır başına bir şarkı', txt.split('\n').length === 3, JSON.stringify(txt));
check('sanatçı - şarkı biçimi', txt.split('\n')[0] === 'A - Bir');
check('satır sonu karakteri düzleştirilir', txt.split('\n')[1] === 'B - İki Satır');
check('sanatçı yoksa yalnızca başlık', formatTxt([{ title: 'Tek', artist: '' }]) === 'Tek\n');

console.log('\nM3U8');

const m3u = formatM3U8([
  { title: 'Bir', artist: 'A', duration: 200 },
  { title: 'İki', artist: 'B' },
]);
check('başlık satırı #EXTM3U', m3u.startsWith('#EXTM3U\n'));
check('süre saniye olarak yazılır', m3u.includes('#EXTINF:200,A - Bir'));
check('süre yoksa -1', m3u.includes('#EXTINF:-1,B - İki'));

console.log('\nBiçim yönlendirmesi ve dosya adı');

check('m3u8 seçimi', formatPlaylistExport([], 'm3u8').startsWith('#EXTM3U'));
check('csv seçimi', formatPlaylistExport([], 'csv').startsWith('\ufeff'));
check('txt seçimi boş listeyi güvenli işler', formatPlaylistExport([], 'txt') === '\n');

const named = buildExportFileName('csv', new Date(2026, 11, 2));
check('dosya adı tarih damgalı', named === 'runmusic-library-2026-12-02.csv', named);
check('uzantı biçime göre', buildExportFileName('m3u8', new Date(2026, 0, 5)).endsWith('.m3u8'));
check('ASCII dosya adı', /^[a-z0-9.-]+$/.test(buildExportFileName('txt', new Date(2026, 4, 9))));

console.log('\nSınır durumları');

check('boş liste', buildExportEntries([]).length === 0);
check(
  'kimliksiz öğe atlanır',
  buildExportEntries([{ id: '', uri: '', filename: '' } as ExportSourceTrack]).length === 0
);
check(
  'bozuk metadata çökmez',
  buildExportEntries([track({ id: 'bad', filename: 'A - B.mp3' })], { bad: undefined }).length === 1
);

console.log('\nSonuç');
if (failures === 0) {
  console.log('  TÜM TESTLER GEÇTİ ✅');
} else {
  console.log(`  ${failures} TEST BAŞARISIZ ❌`);
  (globalThis as any).process.exitCode = 1;
}
