/**
 * İndirilenleri playlist olarak dışa aktarma mantığının doğrulaması.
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
} from '../src/services/playlistExport';
import type { DownloadTask } from '../src/types/download';

let failures = 0;

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  PASS  ${name}`);
  } else {
    failures++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeTask(partial: Partial<DownloadTask> & { id: string }): DownloadTask {
  return {
    title: 'Şarkı',
    artist: 'Sanatçı',
    downloadUrl: 'https://example.com/a.mp3',
    fileName: 'a.mp3',
    status: 'completed',
    progress: 1,
    totalBytes: 1,
    downloadedBytes: 1,
    createdAt: 1,
    storageTarget: 'public',
    ...partial,
  } as DownloadTask;
}

console.log('Görev süzme ve sıralama');

const tasks: DownloadTask[] = [
  makeTask({ id: 'c', title: 'Üçüncü', artist: 'B', completedAt: 300 }),
  makeTask({ id: 'a', title: 'Birinci', artist: 'A', completedAt: 100 }),
  makeTask({ id: 'b', title: 'İkinci', artist: 'A', completedAt: 200 }),
  makeTask({ id: 'x', title: 'Yarım', artist: 'A', status: 'downloading' }),
  makeTask({ id: 'y', title: 'Hatalı', artist: 'A', status: 'failed' }),
  makeTask({ id: 'z', title: 'İptal', artist: 'A', status: 'cancelled' }),
];

const entries = buildExportEntries(tasks);
check('yalnızca tamamlananlar alınır', entries.length === 3, `uzunluk=${entries.length}`);
check('sıra indirilme sırası (completedAt artan)', entries.map((e) => e.title).join('|') === 'Birinci|İkinci|Üçüncü');

check(
  'completedAt yoksa createdAt kullanılır',
  buildExportEntries([
    makeTask({ id: 'p', title: 'Geç', createdAt: 500 }),
    makeTask({ id: 'q', title: 'Erken', createdAt: 10 }),
  ]).map((e) => e.title).join('|') === 'Erken|Geç'
);

console.log('\nTekilleştirme');

const dupes = buildExportEntries([
  makeTask({ id: 'd1', title: 'Aynı Şarkı', artist: 'Sanatçı', completedAt: 1 }),
  makeTask({ id: 'd2', title: 'aynı şarkı ', artist: 'SANATÇI', completedAt: 2 }),
  makeTask({ id: 'd3', title: 'Farklı', artist: 'Sanatçı', completedAt: 3 }),
]);
check('aynı sanatçı + şarkı tek kez', dupes.length === 2, `uzunluk=${dupes.length}`);
check('ilk (en eski) kopya korunur', dupes[0].title === 'Aynı Şarkı');

console.log('\nKullanıcı düzenlemesi ve temizlik');

const edited = buildExportEntries(
  [makeTask({ id: 'e1', title: 'Ham Başlık', artist: 'Ham Sanatçı', duration: 199.6 })],
  {
    e1: { title: 'Düzenlenmiş', artist: 'Düzenleyen', album: '  Albüm   Adı  ' },
  }
);
check('düzenlenmiş başlık korunur', edited[0].title === 'Düzenlenmiş');
check('düzenlenmiş sanatçı korunur', edited[0].artist === 'Düzenleyen');
check('albüm boşlukları sadeleşir', edited[0].album === 'Albüm Adı');

const cleaned = buildExportEntries([
  makeTask({
    id: 'clean',
    title: 'Sezen Aksu - Hadi Bakalım (Official Video)',
    artist: 'Sezen Aksu - Topic',
  }),
]);
check('ham adlar temizlenir', cleaned[0].title === 'Hadi Bakalım', cleaned[0].title);
check('sanatçı sonekleri temizlenir', cleaned[0].artist === 'Sezen Aksu', cleaned[0].artist);

const byLocalId = buildExportEntries(
  [makeTask({ id: 'm2', localFileUri: 'file:///a.mp3' })],
  { 'file:///a.mp3': { album: 'Yerel Albüm' } }
);
check('yerel dosya kimliğinden metadata okunur', byLocalId[0].album === 'Yerel Albüm');

console.log('\nSüre');

const durations = buildExportEntries([
  makeTask({ id: 'du1', title: 'Süre Bir', duration: 199.6 }),
  makeTask({ id: 'du2', title: 'Süre İki', duration: 0 }),
  makeTask({ id: 'du3', title: 'Süre Üç', duration: undefined }),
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
check('dosya adı tarih damgalı', named === 'runmusic-downloads-2026-12-02.csv', named);
check('uzantı biçime göre', buildExportFileName('m3u8', new Date(2026, 0, 5)).endsWith('.m3u8'));
check('ASCII dosya adı', /^[a-z0-9.-]+$/.test(buildExportFileName('txt', new Date(2026, 4, 9))));

console.log('\nSınır durumları');

check('boş liste', buildExportEntries([]).length === 0);
check('başlıksız ve sanatçısız görev atlanır', buildExportEntries([makeTask({ id: 'n', title: '', artist: '' })]).length === 0);
check('bozuk metadata çökmez', buildExportEntries([makeTask({ id: 'bad' })], { bad: undefined }).length === 1);

console.log('\nSonuç');
if (failures === 0) {
  console.log('  TÜM TESTLER GEÇTİ ✅');
} else {
  console.log(`  ${failures} TEST BAŞARISIZ ❌`);
  (globalThis as any).process.exitCode = 1;
}
