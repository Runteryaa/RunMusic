/**
 * Metadata koruma, kelime senkronu tespiti ve oynatma modu seçimi doğrulaması.
 *
 * Çalıştırma:
 *   npx tsc scripts/verify-metadata-lyrics-mode.ts --ignoreConfig --outDir .tmp-verify \
 *     --module commonjs --target es2020 --moduleResolution bundler --skipLibCheck
 *   node .tmp-verify/scripts/verify-metadata-lyrics-mode.js
 */

import {
  buildMissingArtworkBatch,
  buildPreservingMetadataBatch,
  mergePreservingEdits,
} from '../src/services/metadataMerge';
import { lineHasWordTiming, linesHaveWordTiming } from '../src/services/lyricsWordTiming';
import { shouldUpgradeLyrics } from '../src/services/lyricsService';
import type { LyricsResult } from '../src/services/lyricsTypes';
import {
  PLAYBACK_MODE_ORDER,
  nextPlaybackMode,
  playbackModeTargets,
  type PlaybackMode,
} from '../src/services/queueMath';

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
section('Metadata koruma (kullanıcı düzenlemesi ezilmez)');

const existing = {
  title: 'Kullanıcının Başlığı',
  artist: 'Kullanıcının Sanatçısı',
  album: 'Albüm',
};

const merged = mergePreservingEdits(existing, {
  title: 'Ham Dosya Başlığı',
  artist: 'Ham Sanatçı',
  artwork: 'file://cover.jpg',
  duration: 213,
});

check('düzenlenen başlık korunur', merged?.title === 'Kullanıcının Başlığı', String(merged?.title));
check('düzenlenen sanatçı korunur', merged?.artist === 'Kullanıcının Sanatçısı');
check('albüm korunur', merged?.album === 'Albüm');
check('eksik kapak tamamlanır', merged?.artwork === 'file://cover.jpg');
check('eksik süre tamamlanır', merged?.duration === 213);

const noChange = mergePreservingEdits(existing, {
  title: 'Başka',
  artist: 'Başka',
  album: 'Başka',
});
check('yazılacak değişiklik yoksa null döner', noChange === null);

const emptyFields = mergePreservingEdits(
  { title: 'Var', artist: '' },
  { title: 'Yeni', artist: 'Dolduruldu', album: 'Yeni Albüm' }
);
check('boş alan doldurulur', emptyFields?.artist === 'Dolduruldu');
check('dolu alan ezilmez', emptyFields?.title === 'Var');
check('yeni alan eklenir', emptyFields?.album === 'Yeni Albüm');

const batch = buildPreservingMetadataBatch({
  ids: ['id-1', 'uri-1', 'local-task'],
  incoming: { title: 'Ham', artist: 'Ham Sanatçı', duration: 100 },
  existing: { 'uri-1': { title: 'Düzenlenmiş' } },
});
check('farklı anahtarlar arasında düzenleme korunur', batch['id-1']?.title === 'Düzenlenmiş');
check('dosya yolu anahtarı da korunur', batch['uri-1']?.title === 'Düzenlenmiş');
check('indirme anahtarına da yazılır', batch['local-task']?.title === 'Düzenlenmiş');
check('eksik süre tamamlanır (batch)', batch['id-1']?.duration === 100);

const artworkBatch = buildMissingArtworkBatch({
  ids: ['a', 'b', 'c'],
  artwork: 'file://new.jpg',
  existing: { a: 'file://kullanici.jpg' },
});
check('kullanıcı kapağı korunur', !('a' in artworkBatch));
check('boş kapak doldurulur', artworkBatch['b'] === 'file://new.jpg');
check('boş anahtar atlanır', !('' in artworkBatch));

// ─────────────────────────────────────────────────────────────────────────────
section('Kelime senkronu tespiti');

const lineOnly = {
  time: 1,
  text: 'tek satır senkron',
  words: [
    { time: 1, text: 'tek' },
    { time: 1, text: 'satır' },
    { time: 1, text: 'senkron' },
  ],
};
const realWordSync = {
  time: 2,
  text: 'gerçek kelime',
  words: [
    { time: 2, text: 'gerçek' },
    { time: 2.4, text: 'kelime' },
  ],
};

check('aynı zamanlı kelimeler word sync sayılmaz', !lineHasWordTiming(lineOnly));
check('farklı zamanlı kelimeler word sync sayılır', lineHasWordTiming(realWordSync));
check('tek kelimeli satır word sync sayılmaz', !lineHasWordTiming({ time: 1, text: 'x', words: [{ time: 1, text: 'x' }] }));
check('kelimesiz satır word sync sayılmaz', !lineHasWordTiming({ time: 1, text: 'x' }));
check(
  'satır listesinde gerçek word sync bulunur',
  linesHaveWordTiming([lineOnly, realWordSync])
);
check('yalnızca satır senkronu word sync değildir', !linesHaveWordTiming([lineOnly]));
check('boş liste word sync değildir', !linesHaveWordTiming([]));

// ─────────────────────────────────────────────────────────────────────────────
section('Otomatik söz aramasında sağlayıcı önceliği');

function lyricResult(overrides: Partial<LyricsResult>): LyricsResult {
  return {
    trackName: 'Şarkı',
    artistName: 'Sanatçı',
    syncedLyrics: null,
    plainLyrics: null,
    parsedLines: [],
    source: 'lrclib',
    ...overrides,
  };
}

const plainLrclib = lyricResult({
  source: 'lrclib',
  plainLyrics: 'düz söz',
  parsedLines: [{ time: 0, text: 'düz söz' }],
});
const lrcRedWord = lyricResult({
  source: 'lrc.red',
  ttml: '<tt/>',
  parsedLines: [realWordSync],
});
const lrclibWord = lyricResult({
  source: 'lrclib',
  lyricsfile: 'words:',
  parsedLines: [realWordSync],
});
const userChosen = lyricResult({
  source: 'genius',
  plainLyrics: 'kullanıcı seçimi',
  isUserSelected: true,
  parsedLines: [{ time: 0, text: 'kullanıcı seçimi' }],
});

check('kullanıcı seçimi asla ezilmez', !shouldUpgradeLyrics(userChosen, lrcRedWord));
check('düz söz, lrc.red hece senkronuna yükseltilir', shouldUpgradeLyrics(plainLrclib, lrcRedWord));
check(
  'lrc.red hece senkronu, LRCLIB hece senkronuna ezilmez',
  !shouldUpgradeLyrics(lrcRedWord, lrclibWord)
);
check(
  'LRCLIB önceliği seçiliyken LRCLIB hece senkronu korunur',
  !shouldUpgradeLyrics(lrclibWord, lrcRedWord, true)
);
check('aynı sonuç yeniden yazılmaz', !shouldUpgradeLyrics(lrcRedWord, lrcRedWord));
check('önbellek yoksa yeni sonuç yazılır', shouldUpgradeLyrics(null, plainLrclib));

// ─────────────────────────────────────────────────────────────────────────────
section('Oynatma modu seçimi');

const modes: PlaybackMode[] = ['repeat-all', 'shuffle', 'smart', 'repeat-one'];
check('dört mod vardır', PLAYBACK_MODE_ORDER.length === 4);
check(
  'döngü sırası korunur',
  PLAYBACK_MODE_ORDER.join(',') === ['repeat-all', 'shuffle', 'smart', 'repeat-one'].join(',')
);
check('sıradaki mod doğru', nextPlaybackMode('repeat-all') === 'shuffle');
check('döngü başa döner', nextPlaybackMode('repeat-one') === 'repeat-all');

for (const mode of modes) {
  const targets = playbackModeTargets(mode);
  check(
    `${mode} hedefleri tutarlı`,
    mode === 'repeat-one'
      ? targets.repeatOne && !targets.shuffle
      : mode === 'shuffle'
        ? targets.shuffle && !targets.smartShuffle && !targets.repeatOne
        : mode === 'smart'
          ? targets.shuffle && targets.smartShuffle && !targets.repeatOne
          : !targets.shuffle && !targets.repeatOne,
    JSON.stringify(targets)
  );
}

// ─────────────────────────────────────────────────────────────────────────────
if (failures > 0) {
  console.log(`\n${failures} kontrol başarısız.`);
  (globalThis as any).process.exitCode = 1;
} else {
  console.log('\nTüm kontroller başarılı.');
}
