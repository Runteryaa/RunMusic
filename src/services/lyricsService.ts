import { parseTtml, parseTtmlPlainText, type LyricDisplayRow } from './lyricsTtml';
import {
  fetchLrcRedInfo,
  fetchLrcRedPlainLyrics,
  fetchLrcRedTtml,
  hasUnrequestedVersion,
  scoreLrcRedHit,
  searchLrcRed,
  type LrcRedHit,
  type LrcRedInfo,
} from './lrcRed';
import type {
  LyricLine,
  LyricWord,
  LyricsCandidate,
  LyricsResult,
  LyricsSource,
} from './lyricsTypes';
import { linesHaveWordTiming } from './lyricsWordTiming';
import { durationSimilarity, isDurationMismatch } from './lyricsMatch';

export type { LyricLine, LyricWord, LyricsCandidate, LyricsResult, LyricsSource };
export type { LyricDisplayRow };
export { parseTtml, buildLyricRows, splitBackgroundVocals, isGeniusSectionHeader, getGeniusSectionLabel } from './lyricsTtml';
export {
  searchLrcRed,
  fetchLrcRedTtml,
  fetchLrcRedInfo,
  scoreLrcRedHit,
  hasUnrequestedVersion,
} from './lrcRed';
export { linesHaveWordTiming, lineHasWordTiming } from './lyricsWordTiming';

/**
 * Parse an LRC string into an array of { time: number, text: string, words?: LyricWord[] } objects.
 * Supports mm:ss.xx, mm:ss.xxx, mm:ss:xx, mm:ss, and enhanced LRC with <mm:ss.xx> word tags.
 */
export function parseLRC(lrc: string): LyricLine[] {
  if (!lrc) return [];
  const lines = lrc.split('\n');
  const result: LyricLine[] = [];
  const lineTimeRegex = /\[(\d{1,3}):(\d{2})(?:[\.:](\d{1,3}))?\]/g;

  for (const line of lines) {
    const times: number[] = [];
    let match: RegExpExecArray | null;
    lineTimeRegex.lastIndex = 0;

    while ((match = lineTimeRegex.exec(line)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const centiseconds = match[3] ? parseInt(match[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      times.push(minutes * 60 + seconds + centiseconds / 1000);
    }

    if (times.length === 0) continue;

    const content = line.replace(/\[\d{1,3}:\d{2}(?:[\.:]\d{1,3})?\]/g, '').trim();
    if (!content) continue;

    // Check for Enhanced LRC format (<mm:ss.xx> word timestamps)
    let words: LyricWord[] = [];
    if (/<\d{1,3}:\d{2}/.test(content)) {
      const tokens = content.split(/(<\d{1,3}:\d{2}(?:[\.:]\d{1,3})?>)/g).filter(Boolean);
      let currentWordTime = times[0];
      for (const token of tokens) {
        const timeMatch = token.match(/<(\d{1,3}):(\d{2})(?:[\.:](\d{1,3}))?>/);
        if (timeMatch) {
          const m = parseInt(timeMatch[1], 10);
          const s = parseInt(timeMatch[2], 10);
          const cs = timeMatch[3] ? parseInt(timeMatch[3].padEnd(3, '0').slice(0, 3), 10) : 0;
          currentWordTime = m * 60 + s + cs / 1000;
        } else if (token.length > 0) {
          words.push({
            time: currentWordTime,
            text: token,
          });
        }
      }

      for (let i = 0; i < words.length - 1; i++) {
        words[i].endTime = words[i + 1].time;
      }
    }

    const cleanText = content
      .replace(/<\d{1,3}:\d{2}(?:[\.:]\d{1,3})?>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    for (const t of times) {
      result.push({
        time: t,
        text: cleanText,
        words: words.length > 0 ? words : undefined,
      });
    }
  }

  return result.filter((l) => l.text.length > 0).sort((a, b) => a.time - b.time);
}

/**
 * Parses LRCLIB's YAML lyricsfile format into LyricLine[] with word-by-word timestamps.
 */
export function parseLyricsFile(yaml: string): LyricLine[] {
  if (!yaml) return [];
  const rawLines = yaml.split('\n');
  const result: LyricLine[] = [];
  let currentLine: LyricLine | null = null;
  let currentWords: LyricWord[] = [];
  let lineIndent = -1;
  let inWords = false;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // Detect indentation
    const listItemMatch = raw.match(/^(\s*)-\s+(.*)$/);
    if (listItemMatch) {
      const itemIndent = listItemMatch[1].length;
      const rest = listItemMatch[2].trim();

      // If we were inside words, check if indent dropped back to line-level
      if (inWords && lineIndent >= 0 && itemIndent <= lineIndent) {
        inWords = false;
      }

      if (inWords) {
        let wordText = '';
        const wordTextMatch = rest.match(/^text:\s*(.*)$/);
        if (wordTextMatch) {
          wordText = wordTextMatch[1].trim().replace(/^['"]|['"]$/g, '');
        }
        currentWords.push({ text: wordText, time: 0 });
      } else {
        if (currentLine) {
          if (currentWords.length > 0) currentLine.words = currentWords;
          result.push(currentLine);
        }
        lineIndent = itemIndent;
        inWords = false;
        currentWords = [];

        let lineText = '';
        const lineTextMatch = rest.match(/^text:\s*(.*)$/);
        if (lineTextMatch) {
          lineText = lineTextMatch[1].trim().replace(/^['"]|['"]$/g, '');
        }
        currentLine = { text: lineText, time: 0 };
      }
      continue;
    }

    if (trimmed.startsWith('words:')) {
      inWords = true;
      continue;
    }

    if (trimmed.startsWith('text:')) {
      const val = trimmed.replace(/^text:\s*/, '').replace(/^['"]|['"]$/g, '');
      if (inWords && currentWords.length > 0) {
        currentWords[currentWords.length - 1].text = val;
      } else if (currentLine) {
        currentLine.text = val;
      }
      continue;
    }

    if (trimmed.startsWith('start_ms:')) {
      const ms = parseInt(trimmed.replace(/^start_ms:\s*/, ''), 10);
      const timeSec = isNaN(ms) ? 0 : ms / 1000;
      if (inWords && currentWords.length > 0) {
        currentWords[currentWords.length - 1].time = timeSec;
      } else if (currentLine) {
        currentLine.time = timeSec;
      }
      continue;
    }

    if (trimmed.startsWith('end_ms:')) {
      const ms = parseInt(trimmed.replace(/^end_ms:\s*/, ''), 10);
      const timeSec = isNaN(ms) ? 0 : ms / 1000;
      if (inWords && currentWords.length > 0) {
        currentWords[currentWords.length - 1].endTime = timeSec;
      } else if (currentLine) {
        currentLine.endTime = timeSec;
      }
      continue;
    }

    if (trimmed.startsWith('plain:') || trimmed.startsWith('metadata:') || trimmed.startsWith('lines:')) {
      inWords = false;
    }
  }

  if (currentLine) {
    if (currentWords.length > 0) currentLine.words = currentWords;
    result.push(currentLine);
  }

  return result.filter((l) => l.text && l.text.length > 0).sort((a, b) => a.time - b.time);
}

/**
 * Parses Apple TTML first when present, then LRCLIB's YAML lyricsfile, then an
 * LRC string, prioritizing whichever has word-level sync.
 */
export function parseAnySyncedLyrics(
  lyricsfile?: string | null,
  syncedLyrics?: string | null,
  ttml?: string | null
): LyricLine[] {
  // lrc.red sonuçları ham TTML taşır; satırlar her açılışta buradan üretilir.
  if (ttml && ttml.trim()) {
    const fromTtml = parseTtml(ttml);
    if (fromTtml.length > 0) return fromTtml;
  }

  let fromYaml: LyricLine[] = [];
  if (lyricsfile && lyricsfile.trim()) {
    fromYaml = parseLyricsFile(lyricsfile);
    const yamlHasWords = linesHaveWordTiming(fromYaml);
    if (yamlHasWords) {
      return fromYaml;
    }
  }

  let fromLrc: LyricLine[] = [];
  if (syncedLyrics && syncedLyrics.trim()) {
    fromLrc = parseLRC(syncedLyrics);
    const lrcHasWords = linesHaveWordTiming(fromLrc);
    if (lrcHasWords) {
      return fromLrc;
    }
  }

  if (fromYaml.length > 0) return fromYaml;
  if (fromLrc.length > 0) return fromLrc;
  return [];
}

/**
 * Ham sağlayıcı kaydı gerçekten kelime senkronu taşıyor mu?
 *
 * `lyricsfile.includes('words:')` yalnızca "YAML'de words dizisi var" demek;
 * bazı belgelerde bütün kelimeler aynı ana yazılıyor (satır senkronu). Rozet
 * ve sıralama için kelimelerin farklı zamanları olduğunu doğrularız.
 */
function rawHasWordTiming(r: any): boolean {
  if (!r) return false;
  if (r.hasWordSync) return true;
  if (typeof r.lyricsfile !== 'string' || !r.lyricsfile.includes('words:')) return false;
  return linesHaveWordTiming(parseAnySyncedLyrics(r.lyricsfile, r.syncedLyrics));
}

/**
 * Common YouTube suffix/noise patterns to strip from track & artist strings.
 * Order matters: strip compound phrases before individual words.
 * Ported directly from Runteryaa/YT-LyricPopup background.js.
 */
export const YT_NOISE_PATTERNS = [
  // Video type labels (inside or outside brackets)
  /official\s*(music\s*)?video/gi,
  /official\s*audio/gi,
  /official\s*lyric\s*video/gi,
  /official\s*visualizer/gi,
  /official\s*clip/gi,
  /lyric\s*video/gi,
  /lyrics?\s*video/gi,
  /audio\s*only/gi,
  /music\s*video/gi,
  /official\s*mv/gi,
  /\bmv\b/gi,
  /\bm\/v\b/gi,
  /visuali[sz]er/gi,
  /\bvideo\s*clip\b/gi,
  /\bofficial\b/gi,

  // Quality / format tags
  /\b(4k|8k|hd|hq|full\s*hd|1080p|720p|explicit)\b/gi,

  // "Prod." credits
  /prod\.?\s*(by\s*)?[^,\-\[\]()\n]+/gi,

  // Features — must come AFTER prod. strip
  /[\(\[]\s*feat\.?.*?[\)\]]/gi,     // (feat. x) or [feat. x]
  /[\(\[]\s*ft\.?.*?[\)\]]/gi,       // (ft. x)
  /,?\s*feat(uring)?\.?\s+[^,\-\[\]()\n]+/gi,
  /,?\s*ft\.?\s+[^,\-\[\]()\n]+/gi,

  // Bracketed/parenthesised leftovers (generic — run last)
  /\([^)]*\)/g,
  /\[[^\]]*\]/g,
];

export const AUDIO_EXTENSIONS_REGEX =
  /\.(mp3|m4a|wav|flac|aac|ogg|opus|wma|aiff|alac|ape|mp4|webm)$/i;

/**
 * Strip YouTube noise from a title segment (track name or full title).
 * Preserves the core song/artist name without breaking titles containing dots (like feat. or ft.).
 * Ported directly from Runteryaa/YT-LyricPopup background.js.
 */
export function cleanYouTubeTitle(str?: string | null): string {
  let s = str || '';

  // Remove audio file extension if present (for local audio files!)
  s = s.replace(AUDIO_EXTENSIONS_REGEX, '');

  // Remove wrapping or standalone double quotes
  s = s.replace(/["'“”‘’]/g, '');

  // Parantez ve köşeli parantez içindeki her şeyi (parantezler dahil) kaldır
  while (/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/.test(s)) {
    s = s.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ');
  }
  s = s.replace(/\s*[\(\[\{][^\)\]\}]*$/, ' ');
  s = s.replace(/[()\[\]{}⟨⟩]/g, ' ');

  for (const pat of YT_NOISE_PATTERNS) {
    s = s.replace(pat, ' ');
  }

  // "-" ve benzeri tire/alt çizgi karakterlerini kaldır
  s = s.replace(/[-–—―−‐_]/g, ' ');

  // Collapse multiple spaces / trim trailing punctuation
  return s.replace(/^[\s,.:;|\/~+]+|[\s,.:;|\/~+]+$/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Creates a RegExp pattern string for a given name that matches both
 * ASCII and Turkish diacritic variants (e.g. "s" matches "s" or "ş",
 * "i" matches "i", "ı", "İ", "I", etc.).
 */
export function buildDiacriticPattern(name: string): string {
  return name
    .trim()
    .split('')
    .map((c) => {
      if (/[iİıI]/i.test(c)) return '[iİıI]';
      if (/[sşSŞ]/i.test(c)) return '[sşSŞ]';
      if (/[cçCÇ]/i.test(c)) return '[cçCÇ]';
      if (/[gğGĞ]/i.test(c)) return '[gğGĞ]';
      if (/[oöOÖ]/i.test(c)) return '[oöOÖ]';
      if (/[uüUÜ]/i.test(c)) return '[uüUÜ]';
      if (/\s/.test(c)) return '\\s+';
      return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
}

interface CompiledArtistRegexes {
  prefixSep: RegExp;
  prefixSpace: RegExp;
  suffixSep: RegExp;
  suffixBy: RegExp;
  suffixSpace: RegExp;
  bracket: RegExp;
  word: RegExp;
}

const ARTIST_REGEX_CACHE = new Map<string, CompiledArtistRegexes>();

function getCompiledArtistRegexes(cand: string): CompiledArtistRegexes {
  const key = cand.toLowerCase();
  const cached = ARTIST_REGEX_CACHE.get(key);
  if (cached) return cached;

  const pat = buildDiacriticPattern(cand);
  const regexes: CompiledArtistRegexes = {
    prefixSep: new RegExp(`^${pat}\\s*[-–—―−‐:|~_/]+\\s*`, 'iu'),
    prefixSpace: new RegExp(`^${pat}\\s+`, 'iu'),
    suffixSep: new RegExp(`\\s*[-–—―−‐:|~_/]+\\s*${pat}$`, 'iu'),
    suffixBy: new RegExp(`\\s+by\\s+${pat}$`, 'iu'),
    suffixSpace: new RegExp(`\\s+${pat}$`, 'iu'),
    bracket: new RegExp(`\\s*[\\[\\({]\\s*${pat}\\s*[\\]\\)}]`, 'iu'),
    word: new RegExp(`(^|[^\\p{L}\\p{N}])${pat}(?=$|[^\\p{L}\\p{N}])`, 'giu'),
  };

  if (ARTIST_REGEX_CACHE.size > 500) {
    ARTIST_REGEX_CACHE.clear();
  }
  ARTIST_REGEX_CACHE.set(key, regexes);
  return regexes;
}

/**
 * Başlık içerisindeki mükerrer sanatçı adını temizler.
 * Örneğin:
 * - "Duman - Kırmış Kalbini" (artist="Duman") -> "Kırmış Kalbini"
 * - "Duman : Kırmış Kalbini" (artist="Duman") -> "Kırmış Kalbini"
 * - "Duman Kırmış Kalbini" (artist="Duman") -> "Kırmış Kalbini"
 * - "Kırmış Kalbini - Duman" (artist="Duman") -> "Kırmış Kalbini"
 * - "Kırmış Kalbini by Duman" (artist="Duman") -> "Kırmış Kalbini"
 * - "Kırmış Kalbini (Duman)" (artist="Duman") -> "Kırmış Kalbini"
 */
export function stripArtistFromTitle(title?: string | null, artist?: string | null): string {
  if (!title) return '';
  let result = title.trim();
  const cleanArt = cleanYouTubeTitle(artist || '').trim();

  if (
    !cleanArt ||
    cleanArt.toLowerCase() === 'local audio' ||
    cleanArt.toLowerCase() === 'bilinmeyen sanatci' ||
    cleanArt.toLowerCase() === 'bilinmeyen sanatçı' ||
    cleanArt.toLowerCase() === 'unknown artist'
  ) {
    return result;
  }

  // Sanatçı adayları: Tam sanatçı adı ve virgül/&/feat ile ayrılmış tekil sanatçılar
  const rawCandidates = [
    cleanArt,
    ...cleanArt.split(/\s*(?:[,&+/|]|(?:\s+(?:feat\.?|ft\.?|featuring|with|x)\s+))\s*/i),
  ];
  const candidates = Array.from(new Set(rawCandidates))
    .map((c) => c.trim())
    .filter((c) => c.length > 1)
    .sort((a, b) => b.length - a.length);

  const sanitizeRemainder = (stripped: string): string => {
    const s = stripped.trim();
    if (!s) return result;
    if (/^([&+,/|~_-]|(feat|ft|with|x)\b)/i.test(s)) {
      const dashMatch = s.match(/[-–—―−‐_]\s*(.+)$/);
      if (dashMatch && dashMatch[1]?.trim()) {
        return dashMatch[1].trim();
      }
      return result;
    }
    return s;
  };

  for (const cand of candidates) {
    const regexes = getCompiledArtistRegexes(cand);

    // 1. Başta sanatçı ve ayırıcı: "Artist - Title", "Artist : Title", vb.
    if (regexes.prefixSep.test(result)) {
      const stripped = sanitizeRemainder(result.replace(regexes.prefixSep, ''));
      if (stripped.length > 0) {
        result = stripped;
        continue;
      }
    }

    // 2. Başta sanatçı ve boşluk: "Artist Title"
    if (regexes.prefixSpace.test(result)) {
      const stripped = sanitizeRemainder(result.replace(regexes.prefixSpace, ''));
      if (stripped.length > 0) {
        result = stripped;
        continue;
      }
    }

    // 3. Sonda sanatçı ve ayırıcı: "Title - Artist"
    if (regexes.suffixSep.test(result)) {
      const stripped = sanitizeRemainder(result.replace(regexes.suffixSep, ''));
      if (stripped.length > 0) {
        result = stripped;
        continue;
      }
    }

    // 4. "Title by Artist"
    if (regexes.suffixBy.test(result)) {
      const stripped = sanitizeRemainder(result.replace(regexes.suffixBy, ''));
      if (stripped.length > 0) {
        result = stripped;
        continue;
      }
    }

    // 5. Sonda boşlukla sanatçı: "Title Artist"
    if (regexes.suffixSpace.test(result)) {
      const stripped = sanitizeRemainder(result.replace(regexes.suffixSpace, ''));
      if (stripped.length > 0) {
        result = stripped;
        continue;
      }
    }

    // 6. Parantez içi: "Title (Artist)"
    if (regexes.bracket.test(result)) {
      const stripped = sanitizeRemainder(result.replace(regexes.bracket, ''));
      if (stripped.length > 0) {
        result = stripped;
        continue;
      }
    }

    // 7. Kelime sınırlarında genel temizlik (kelime içi parçaları bozmadan: "Can" vs "Heyecan")
    if (regexes.word.test(result)) {
      const stripped = result.replace(regexes.word, '$1').trim();
      const sanitized = sanitizeRemainder(stripped);
      if (sanitized.length > 0) {
        result = sanitized;
      }
    }
  }

  return result;
}

const TITLE_CLEAN_CACHE = new Map<string, string>();
const MAX_TITLE_CACHE = 2000;

/**
 * Parça başlığını kullanıcı arayüzü ve etiketler için tamamen arındırır:
 * 1. Dosya uzantılarını (.mp3 vb.) siler.
 * 2. Boru (|) sonrası etiketleri siler.
 * 3. Başındaki parça numaralarını ("01 - ", "1. ") siler.
 * 4. Tırnak işaretlerini temizler.
 * 5. Parantez ve köşeli parantez içindeki her şeyi (parantezler dahil) siler.
 * 6. YouTube/video gürültülerini ("Official Video", "4K" vb.) siler.
 * 7. Başlıkta geçen sanatçı adını başlıktan tamamen kaldırır.
 * 8. "-" (tire) ve benzeri ayırıcıları kaldırır.
 * 9. Baş/son sarkan "by", "feat" gibi bağlaçları temizler.
 * 10. Çoklu boşlukları ve gereksiz noktalamaları temizler.
 * 11. Başlığın boş kalmaması için güvenli geri dönüş (fallback) sağlar.
 */
export function cleanDisplayTitle(rawTitle?: string | null, artist?: string | null): string {
  if (!rawTitle) return '';
  const cacheKey = `${rawTitle}\u001F${artist || ''}`;
  const cached = TITLE_CLEAN_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  let s = rawTitle || '';

  // 1. Ses dosyası uzantısını kaldır
  s = s.replace(AUDIO_EXTENSIONS_REGEX, '');

  // 2. Boru (|) karakterinden sonrasını kes (genelde video meta verisidir)
  if (s.includes('|')) {
    s = s.split('|')[0].trim();
  }

  // 3. Başlangıçtaki şarkı sıralama numaralarını ("01 - ", "01. ", "1 - ") temizle
  s = s.replace(/^\s*\d{1,3}\s*[\.\-–—―−‐_]\s*/, '');

  // 4. Tırnak işaretlerini temizle
  s = s.replace(/["'“”‘’]/g, '');

  // 5. Parantez ve köşeli parantez içindeki her şeyi (parantezler dahil) kaldır
  while (/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/.test(s)) {
    s = s.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ');
  }
  // Kapanmamış parantezleri de temizle: örn. "(Official Video"
  s = s.replace(/\s*[\(\[\{][^\)\]\}]*$/, ' ');
  s = s.replace(/[()\[\]{}⟨⟩]/g, ' ');

  // 6. YouTube video eklerini temizle
  for (const pat of YT_NOISE_PATTERNS) {
    s = s.replace(pat, ' ');
  }

  // Başlığın sanatçı ayıklaması öncesi temiz hali (self-titled veya boş kalma durumunda fallback)
  const cleanedBeforeArtist = s
    .replace(/[-–—―−‐_]/g, ' ')
    .replace(/^[\s,.:;|\/~+]+|[\s,.:;|\/~+]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // 7. Sanatçı adını başlıktan temizle
  const cleanArt = cleanYouTubeTitle(artist || '').trim();
  const hasValidArtist =
    cleanArt &&
    cleanArt.toLowerCase() !== 'local audio' &&
    cleanArt.toLowerCase() !== 'bilinmeyen sanatci' &&
    cleanArt.toLowerCase() !== 'bilinmeyen sanatçı' &&
    cleanArt.toLowerCase() !== 'unknown artist';

  if (hasValidArtist) {
    s = stripArtistFromTitle(s, cleanArt);
  }

  // 8. "-" (tire) ve benzeri ayırıcı karakterleri tamamen kaldır
  s = s.replace(/[-–—―−‐_]/g, ' ');

  // 9. Baş veya sonda sarkan bağlaçları temizle
  s = s.replace(/\s+\b(by|feat\.?|ft\.?|featuring|with)\s*$/iu, '');
  s = s.replace(/^\s*\b(by|feat\.?|ft\.?|featuring|with)\s+/iu, '');

  // 10. Çoklu boşlukları ve sarkan noktalamaları temizle
  s = s.replace(/^[\s,.:;|\/~+]+|[\s,.:;|\/~+]+$/g, '').replace(/\s+/g, ' ').trim();

  // 11. Güvenli geri dönüş (Başlık asla boş olmamalı)
  if (!s || s.length === 0) {
    s = cleanedBeforeArtist || cleanYouTubeTitle(rawTitle) || (rawTitle || '').trim();
  }

  if (TITLE_CLEAN_CACHE.size >= MAX_TITLE_CACHE) {
    const iter = TITLE_CLEAN_CACHE.keys();
    for (let i = 0; i < 400; i++) {
      const next = iter.next();
      if (next.done) break;
      TITLE_CLEAN_CACHE.delete(next.value);
    }
  }
  TITLE_CLEAN_CACHE.set(cacheKey, s);

  return s;
}

// Alias for backwards compatibility
export const cleanTrackTitle = cleanDisplayTitle;

/**
 * Extracts and cleans search keywords from a video / audio title.
 * Ported directly from Runteryaa/YT-LyricPopup background.js.
 */
export function getSearchKeywords(videoTitle: string, channelName = '') {
  // Strip audio extension and anything after a pipe character since it's usually just metadata
  let titleBeforePipe = (videoTitle || '')
    .replace(AUDIO_EXTENSIONS_REGEX, '')
    .split('|')[0]
    .trim();

  // Strip leading track numbers like "01 - ", "01. ", "1 - ", etc.
  titleBeforePipe = titleBeforePipe.replace(/^\d{1,3}\s*[\.\-–—―−‐_]\s*/, '');

  // Parse "Artist - Title" (lazy on artist side to handle "A & B - Song")
  const dashMatch = titleBeforePipe.match(/^(.+?)\s*[-–—―−‐]\s*(.+)$/);

  // Clean both halves: strip "Official Music Video", "ft. x", "4K", etc.
  const rawArtist = dashMatch ? dashMatch[1].trim() : '';
  const rawTrack = dashMatch ? dashMatch[2].trim() : titleBeforePipe.trim();

  let expectedArtist = cleanYouTubeTitle(rawArtist || channelName);
  let expectedTrack = cleanDisplayTitle(rawTrack, expectedArtist || channelName);

  const cleanChannel = cleanYouTubeTitle(channelName);

  let cleanedFullTitle = expectedTrack;
  if (dashMatch && expectedArtist) {
    cleanedFullTitle = `${expectedArtist} ${expectedTrack}`;
  } else if (expectedArtist && expectedTrack) {
    cleanedFullTitle = `${expectedArtist} ${expectedTrack}`;
  }

  return { expectedArtist, expectedTrack, cleanChannel, cleanedFullTitle, dashMatch, titleBeforePipe };
}


export function parseArtistAndTitle(rawTitle: string, defaultArtist = ''): { artist: string; title: string } {
  const safeDefaultArtist =
    defaultArtist && defaultArtist !== 'Local Audio' && defaultArtist !== 'Bilinmeyen Sanatçı'
      ? defaultArtist
      : '';

  const { expectedArtist, expectedTrack } = getSearchKeywords(rawTitle, safeDefaultArtist);

  return {
    artist: expectedArtist || cleanYouTubeTitle(safeDefaultArtist),
    title: expectedTrack || cleanYouTubeTitle(rawTitle),
  };
}

export function createLyricsLookupKey(title?: string, artist?: string): string {
  const normTitle = normalise(cleanYouTubeTitle(title || ''));
  const normArtist = normalise(cleanYouTubeTitle(artist || ''));
  if (normArtist && normArtist !== 'local audio' && normArtist !== 'bilinmeyen sanatci') {
    return `art_${normArtist}___tit_${normTitle}`;
  }
  return `tit_${normTitle}`;
}

export function getLyricsCacheKeys(params: {
  id?: string;
  url?: string;
  title?: string;
  artist?: string;
  rawTitle?: string;
}): string[] {
  const keys = new Set<string>();
  if (params.id) keys.add(params.id);
  if (params.url) {
    keys.add(params.url);
    try {
      const filename = decodeURIComponent(params.url.split('/').pop() || '');
      if (filename) {
        const cleanFn = filename.replace(AUDIO_EXTENSIONS_REGEX, '');
        keys.add(`fn_${cleanFn}`);
        keys.add(`fn_${cleanYouTubeTitle(cleanFn)}`);
      }
    } catch {}
  }

  const { expectedArtist, expectedTrack, cleanedFullTitle } = getSearchKeywords(
    params.title || params.rawTitle || '',
    params.artist || ''
  );

  if (expectedTrack) {
    keys.add(createLyricsLookupKey(expectedTrack, expectedArtist));
    keys.add(createLyricsLookupKey(expectedTrack));
  }
  if (cleanedFullTitle) {
    keys.add(createLyricsLookupKey(cleanedFullTitle));
  }
  if (params.title) {
    keys.add(createLyricsLookupKey(params.title, params.artist));
    keys.add(createLyricsLookupKey(params.title));
  }
  if (params.rawTitle && params.rawTitle !== params.title) {
    keys.add(createLyricsLookupKey(params.rawTitle, params.artist));
    keys.add(createLyricsLookupKey(params.rawTitle));
  }

  return Array.from(keys).filter(Boolean);
}

function normalise(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similarity(a: string, b: string): number {
  const setA = new Set(normalise(a).split(' ').filter(Boolean));
  const setB = new Set(normalise(b).split(' ').filter(Boolean));
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  return intersection / (setA.size + setB.size - intersection);
}

function scoreResult(
  result: any,
  expectedArtist: string,
  expectedTrack: string,
  duration?: number
): number {
  const artistSim = expectedArtist ? similarity(result.artistName, expectedArtist) : 0.8;
  const trackSim = expectedTrack ? similarity(result.trackName, expectedTrack) : 0.8;
  /*
   * Süre, aynı adı taşıyan farklı kayıtları ayıran tek nesnel sinyaldir.
   * Bu yüzden puanlamaya dahil edilir; sanatçı bilinmediğinde ise ağırlığı
   * artar (başlık tek başına yeterli değil).
   */
  const durSim = durationSimilarity(duration, result?.duration);
  const score = expectedArtist
    ? artistSim * 0.6 + trackSim * 0.3 + durSim * 0.1
    : trackSim * 0.8 + durSim * 0.2;
  const hasWord = rawHasWordTiming(result);
  const wordBonus = hasWord ? 0.003 : 0;
  const syncBonus = result.syncedLyrics ? 0.001 : 0;
  return score + wordBonus + syncBonus;
}

function pickBest(
  results: any[],
  expectedArtist: string,
  expectedTrack: string,
  duration?: number
): any | null {
  const isWordSync = (r: any) => rawHasWordTiming(r);

  /*
   * Süresi belirgin biçimde farklı kayıtlar başka bir şarkıdır (ör. aynı adı
   * taşıyan yabancı bir parça) ve hiç değerlendirilmez. Eskiden yalnızca puanı
   * düşüyordu; hece senkronlu yanlış kayıt bu yüzden doğru kaydın önüne
   * geçebiliyordu.
   */
  const byDuration = results.filter((r) => !isDurationMismatch(duration, r?.duration));
  const relevant = byDuration.filter((r) => !hasUnrequestedVersion(r?.trackName, expectedTrack));
  /*
   * Sürüm filtresi her adayı eleyebilir (ör. cihazdaki dosya adında sürüm
   * belirteci yok ama sağlayıcıdaki tüm kayıtlar "… (Remix)"). Hiç aday
   * bırakmamak sözleri tamamen kaybettirirdi; bu durumda süreye uyan adaylara
   * geri düşülür.
   */
  const pool = relevant.length > 0 ? relevant : byDuration;

  if (!expectedArtist && !expectedTrack) {
    return pool.find(isWordSync) || pool.find((r) => r.syncedLyrics) || pool[0] || null;
  }
  const scored = pool
    .map((r) => ({ r, score: scoreResult(r, expectedArtist, expectedTrack, duration) }))
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0 || scored[0].score < 0.1) return null;
  /*
   * Hece senkronu yalnızca en iyi eşleşmeye çok yakın sonuçlar arasında
   * tercih edilir. Geniş bir pencere (0.15) kullanıldığında, aynı adlı ama
   * daha kötü eşleşen bir kayıt yalnızca kelime zamanlaması olduğu için
   * doğru şarkının önüne geçiyordu.
   */
  const topScore = scored[0].score;
  const topTier = scored.filter((s) => s.score >= topScore - 0.03).map((s) => s.r);
  return topTier.find(isWordSync) || topTier.find((r) => r.syncedLyrics) || topTier[0] || null;
}

export const LRCLIB_HEADERS: HeadersInit = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  'Lrclib-Client': 'LyricPopup v1.0.0 (https://github.com/Runteryaa/RunMusic)',
  Accept: 'application/json',
};

/**
 * LRCLIB serbest metin araması için sorguyu temizler.
 *
 * Tire ve benzeri ayırıcılar ("-", "–", "—", "‐", "−") LRCLIB'in metin
 * aramasında sonuçları belirgin biçimde bozuyor; bunları boşluğa çevirip
 * kelime eşleşmesine bırakıyoruz. Gerçek adında tire olan parçalar da
 * ("Love-Hate" -> "Love Hate") sorunsuz eşleşmeye devam eder.
 *
 * YALNIZCA `q` parametresine uygulanır: `track_name` / `artist_name` birebir
 * eşleşme için kullanıldığından onlara dokunulmaz.
 */
export function sanitizeLrclibQuery(value: string): string {
  return (value || '')
    .replace(/[\u2010-\u2015\u2212-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildLrclibSearchUrl(params: Record<string, string>): string {
  const query = Object.entries(params)
    .map(([k, v]) => {
      const trimmed = (v ?? '').trim();
      // Ayırıcı temizliğinden SONRA boş kalan sorgular tamamen düşürülür
      // (ör. kullanıcı yalnızca "-" yazdıysa).
      const value = k === 'q' ? sanitizeLrclibQuery(trimmed) : trimmed;
      return [k, value] as const;
    })
    .filter(([, value]) => Boolean(value))
    .map(([k, value]) => `${encodeURIComponent(k)}=${encodeURIComponent(value)}`)
    .join('&');
  return `https://lrclib.net/api/search?${query}`;
}

/**
 * Otomatik aramada LRCLIB strateji zinciri için üst süre (ms).
 *
 * NEDEN: sorgu başlıkları eşleşmediğinde zincir 6 ayrı aramayı sırayla
 * deniyordu. Yavaş bağlantıda bu, sözlerin 10–15 saniye gecikmesi demekti.
 * İlk stratejiler zaten en olası sorgular olduğu için süre dolduğunda kalanlar
 * atlanır; elde edilen adaylar yine puanlanıp kullanılır.
 */
const LRCLIB_SEARCH_BUDGET_MS = 4500;

export async function searchLrclib(
  title: string,
  artist = '',
  duration?: number
): Promise<LyricsResult | null> {
  try {
    const { expectedArtist, expectedTrack, cleanedFullTitle, dashMatch } = getSearchKeywords(
      title,
      artist
    );

    let directFallbackResult: LyricsResult | null = null;
    let directCandidate: LyricsCandidate | null = null;

    // 1. Doğrudan exact /api/get endpoint'ini dene (En hızlı, 503 yükünden etkilenmez)
    if (expectedArtist && expectedTrack) {
      try {
        const getUrl = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(
          expectedArtist
        )}&track_name=${encodeURIComponent(expectedTrack)}`;
        const getRes = await fetch(getUrl, {
          headers: LRCLIB_HEADERS,
        });
        if (getRes.ok) {
          const directData = await getRes.json();
          /*
           * Aynı başlık+sanatçının canlı/uzatılmış kaydı `/api/get`ten
           * dönebilir. Süre belirgin biçimde farklıysa bu birincil sonuç
           * olarak kullanılmaz; aşağıdaki arama stratejileri (süre ile
           * puanlanan) devreye girer.
           */
          if (directData && !isDurationMismatch(duration, directData.duration)) {
            const hasWord = rawHasWordTiming(directData);
            const parsed = parseAnySyncedLyrics(directData.lyricsfile, directData.syncedLyrics);
            const actuallyHasWords = hasWord || linesHaveWordTiming(parsed);

            directCandidate = {
              id: `lrclib-${directData.id}`,
              trackName: directData.trackName,
              artistName: directData.artistName,
              albumName: directData.albumName || '',
              duration: directData.duration || 0,
              hasSynced: !!directData.syncedLyrics || parsed.length > 0,
              hasWordSync: actuallyHasWords,
              syncedLyrics: directData.syncedLyrics || null,
              plainLyrics: directData.plainLyrics || null,
              lyricsfile: directData.lyricsfile || null,
              source: 'lrclib',
            };

            if (directData.syncedLyrics || parsed.length > 0) {
              return {
                id: `lrclib-${directData.id}`,
                trackName: directData.trackName,
                artistName: directData.artistName,
                syncedLyrics: directData.syncedLyrics || null,
                plainLyrics: directData.plainLyrics || null,
                lyricsfile: directData.lyricsfile || null,
                hasWordSync: actuallyHasWords,
                parsedLines: parsed,
                source: 'lrclib',
                candidates: [directCandidate],
              };
            } else if (directData.plainLyrics) {
              directFallbackResult = {
                id: `lrclib-${directData.id}`,
                trackName: directData.trackName,
                artistName: directData.artistName,
                syncedLyrics: null,
                plainLyrics: directData.plainLyrics,
                lyricsfile: null,
                hasWordSync: false,
                parsedLines: [],
                source: 'lrclib',
                candidates: [directCandidate],
              };
            }
          }
        }
      } catch {
        // Doğrudan get başarısız olursa arama stratejileriyle devam et
      }
    }

    // 2. Çoklu arama stratejileri (/api/search)
    const strategies: Record<string, string>[] = [];
    if (expectedArtist && expectedTrack) {
      strategies.push({ track_name: expectedTrack, artist_name: expectedArtist });
      strategies.push({ q: `${expectedArtist} ${expectedTrack}` });
    }
    if (dashMatch && cleanedFullTitle) {
      strategies.push({ q: cleanedFullTitle });
    }
    if (cleanedFullTitle && cleanedFullTitle !== expectedTrack) {
      strategies.push({ q: cleanedFullTitle });
    }
    if (expectedTrack) {
      strategies.push({ q: expectedTrack });
    }
    if (title && title !== expectedTrack) {
      strategies.push({ q: title });
    }
    const norm = normalise(title);
    if (norm && norm !== title.toLowerCase()) {
      strategies.push({ q: norm });
    }

    const allCandidatesMap = new Map<number, { r: any; score: number }>();
    const searchStartedAt = Date.now();

    for (const params of strategies) {
      if (Date.now() - searchStartedAt > LRCLIB_SEARCH_BUDGET_MS) break;
      const searchUrl = buildLrclibSearchUrl(params);
      let res: Response;
      try {
        res = await fetch(searchUrl, {
          headers: LRCLIB_HEADERS,
        });
      } catch {
        continue;
      }

      // 503 Server Overloaded durumunda bir kez kısa bekleme ile tekrar dene
      if (res.status === 503) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        try {
          res = await fetch(searchUrl, {
            headers: LRCLIB_HEADERS,
          });
        } catch {
          continue;
        }
      }

      if (!res.ok) continue;
      const data = await res.json();
      if (!Array.isArray(data) || data.length === 0) continue;

      for (const r of data) {
        if (!allCandidatesMap.has(r.id)) {
          allCandidatesMap.set(r.id, {
            r,
            score: scoreResult(r, expectedArtist, expectedTrack, duration),
          });
        }
      }

      const bestLocal = pickBest(data, expectedArtist, expectedTrack, duration);
      if (bestLocal && (bestLocal.syncedLyrics || bestLocal.lyricsfile)) {
        const sortedCandidates: LyricsCandidate[] = Array.from(allCandidatesMap.values())
          .sort((a, b) => {
            const aWord =
              rawHasWordTiming(a.r)
                ? 2
                : a.r.syncedLyrics
                ? 1
                : 0;
            const bWord =
              rawHasWordTiming(b.r)
                ? 2
                : b.r.syncedLyrics
                ? 1
                : 0;
            if (aWord !== bWord) return bWord - aWord;
            return b.score - a.score;
          })
          .map(({ r }) => {
            const hasWord = rawHasWordTiming(r);
            return {
              id: `lrclib-${r.id}`,
              trackName: r.trackName,
              artistName: r.artistName,
              albumName: r.albumName || '',
              duration: r.duration || 0,
              hasSynced: !!r.syncedLyrics || hasWord,
              hasWordSync: hasWord,
              syncedLyrics: r.syncedLyrics || null,
              plainLyrics: r.plainLyrics || null,
              lyricsfile: r.lyricsfile || null,
              source: 'lrclib' as const,
            };
          });

        const parsed = parseAnySyncedLyrics(bestLocal.lyricsfile, bestLocal.syncedLyrics);
        const actuallyHasWords =
          !!bestLocal.hasWordSync || linesHaveWordTiming(parsed);

        return {
          id: `lrclib-${bestLocal.id}`,
          trackName: bestLocal.trackName,
          artistName: bestLocal.artistName,
          syncedLyrics: bestLocal.syncedLyrics || null,
          plainLyrics: bestLocal.plainLyrics || null,
          lyricsfile: bestLocal.lyricsfile || null,
          hasWordSync: actuallyHasWords,
          parsedLines: parsed,
          source: 'lrclib',
          candidates: sortedCandidates,
        };
      }
    }

    const allResults = Array.from(allCandidatesMap.values()).map((x) => x.r);
    const lrclibCandidates: LyricsCandidate[] = Array.from(allCandidatesMap.values())
      .sort((a, b) => {
        const aWord =
          rawHasWordTiming(a.r)
            ? 2
            : a.r.syncedLyrics
            ? 1
            : 0;
        const bWord =
          rawHasWordTiming(b.r)
            ? 2
            : b.r.syncedLyrics
            ? 1
            : 0;
        if (aWord !== bWord) return bWord - aWord;
        return b.score - a.score;
      })
      .map(({ r }) => {
        const hasWord = rawHasWordTiming(r);
        return {
          id: `lrclib-${r.id}`,
          trackName: r.trackName,
          artistName: r.artistName,
          albumName: r.albumName || '',
          duration: r.duration || 0,
          hasSynced: !!r.syncedLyrics || hasWord,
          hasWordSync: hasWord,
          syncedLyrics: r.syncedLyrics || null,
          plainLyrics: r.plainLyrics || null,
          lyricsfile: r.lyricsfile || null,
          source: 'lrclib' as const,
        };
      });

    if (allResults.length === 0) {
      if (directFallbackResult) {
        return directFallbackResult;
      }
      return null;
    }

    const best = pickBest(allResults, expectedArtist, expectedTrack, duration);
    if (best && (best.syncedLyrics || best.lyricsfile || best.plainLyrics)) {
      const parsed = parseAnySyncedLyrics(best.lyricsfile, best.syncedLyrics);
      const actuallyHasWords = !!best.hasWordSync || linesHaveWordTiming(parsed);

      return {
        id: `lrclib-${best.id}`,
        trackName: best.trackName,
        artistName: best.artistName,
        syncedLyrics: best.syncedLyrics || null,
        plainLyrics: best.plainLyrics || null,
        lyricsfile: best.lyricsfile || null,
        hasWordSync: actuallyHasWords,
        parsedLines: parsed,
        source: 'lrclib',
        candidates: lrclibCandidates,
      };
    }

    if (directFallbackResult) {
      return directFallbackResult;
    }
    return null;
  } catch (e) {
    console.warn('LRCLIB fetch error:', e);
  }
  return null;
}

function removeElementAndChildren(rawHtml: string, prefix: string): string {
  let html = rawHtml;
  let idx = html.indexOf(prefix);
  while (idx !== -1) {
    let openDivs = 0;
    let endIdx = idx;
    let i = idx;
    while (i < html.length) {
      if (html.startsWith('<div', i)) {
        openDivs++;
        i += 4;
      } else if (html.startsWith('</div', i)) {
        openDivs--;
        if (openDivs === 0) {
          endIdx = i + 6;
          break;
        }
        i += 6;
      } else {
        i++;
      }
    }
    if (endIdx === idx) endIdx = idx + prefix.length;
    html = html.substring(0, idx) + html.substring(endIdx);
    idx = html.indexOf(prefix);
  }
  return html;
}

function extractGeniusLyrics(rawHtml: string): string {
  let html = removeElementAndChildren(rawHtml, '<div data-exclude-from-selection="true"');
  let lyrics = '';
  const prefix = '<div data-lyrics-container="true"';
  let idx = html.indexOf(prefix);

  while (idx !== -1) {
    let openDivs = 0;
    let endIdx = idx;
    let i = idx;
    while (i < html.length) {
      if (html.startsWith('<div', i)) {
        openDivs++;
        i += 4;
      } else if (html.startsWith('</div', i)) {
        openDivs--;
        if (openDivs === 0) {
          endIdx = i + 6;
          break;
        }
        i += 6;
      } else {
        i++;
      }
    }

    if (endIdx > idx) {
      let chunk = html.substring(idx, endIdx);
      chunk = chunk.replace(/<br\s*\/?>/gi, '\n');
      chunk = chunk.replace(/<[^>]+>/g, '');
      lyrics += chunk.trim() + '\n\n';
    }

    idx = html.indexOf(prefix, endIdx);
  }

  return lyrics
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#x200B;/g, '');
}

export async function fetchGeniusLyricsByUrl(songUrl: string): Promise<string | null> {
  try {
    const htmlRes = await fetch(songUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    if (!htmlRes.ok) return null;
    const html = await htmlRes.text();
    return extractGeniusLyrics(html);
  } catch (e) {
    console.warn('Genius URL lyrics fetch error:', e);
    return null;
  }
}

export async function searchGenius(title: string, artist = ''): Promise<LyricsResult | null> {
  try {
    const { expectedArtist, expectedTrack, cleanedFullTitle } = getSearchKeywords(title, artist);
    const query = expectedArtist && expectedTrack ? `${expectedArtist} ${expectedTrack}` : cleanedFullTitle;
    if (!query.trim()) return null;

    const searchUrl = `https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(query.trim())}`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const sections = data?.response?.sections || [];
    const songSection = sections.find((s: any) => s.type === 'song');
    if (!songSection || !songSection.hits || songSection.hits.length === 0) return null;

    const geniusCandidates: LyricsCandidate[] = songSection.hits.map((h: any) => ({
      id: `genius-${h.result.id}`,
      trackName: h.result.title,
      artistName: h.result.primary_artist?.name || 'Genius',
      hasSynced: false,
      source: 'genius' as const,
      geniusUrl: h.result.url,
    }));

    const bestHit = (() => {
      // İlk isabet her zaman doğru değil: sanatçı + parça adı uyumuna göre seç.
      const scored = songSection.hits
        .map((h: any) => ({
          result: h.result,
          score: scoreResult(
            {
              artistName: h.result?.primary_artist?.name,
              trackName: h.result?.title,
            },
            expectedArtist,
            expectedTrack
          ),
        }))
        .sort((a: any, b: any) => b.score - a.score);
      return scored[0] && scored[0].score >= 0.1 ? scored[0].result : null;
    })();
    if (!bestHit) return null;
    const songUrl = bestHit.url;
    if (!songUrl) return null;

    const plainLyrics = await fetchGeniusLyricsByUrl(songUrl);
    if (!plainLyrics || plainLyrics.length < 10) return null;

    return {
      id: `genius-${bestHit.id}`,
      trackName: bestHit.title,
      artistName: bestHit.primary_artist?.name || expectedArtist || 'Genius',
      syncedLyrics: null,
      plainLyrics,
      parsedLines: [],
      source: 'genius',
      candidates: geniusCandidates,
      // Genius, sözü çektiğimiz şarkının sanatçı görselini de veriyor. Bu,
      // Deezer'da bulunamayan/karışan sanatçılar için doğrudan kaynaktır.
      artistImageUrl: bestHit.primary_artist?.image_url || null,
      artistImageName: bestHit.primary_artist?.name || null,
    };
  } catch (e) {
    console.warn('Genius fetch error:', e);
    return null;
  }
}

/**
 * Şarkı sözü kaynağı tercihi.
 *
 * Burada tanımlıdır (store'da değil) çünkü `lyricsService` hiçbir şey import
 * etmez ve Node üzerinde test edilebilir kalmalıdır; store ise native modüller
 * çeker. Store bu tipi buradan import eder.
 */
export type LyricsSourcePreference = 'lrc_red_first' | 'lrclib_first' | 'genius_first';

/**
 * Eski söz kaynağı tercihlerini yeni üçlü listeye taşır (persist v18).
 *
 * `lrclib_only` kaldırıldı; bu seçenekteki kullanıcı artık `lrclib_first`
 * (LRCLIB öncelikli, yedekler yine denenir) olarak devam eder. Eski varsayılan
 * `lrclib_first` ise bilinçli bir tercih sayılmaz: kayıt v18'den eskiyse yeni
 * varsayılana (lrc.red) taşınır. v18 ve sonrasında kullanıcının açıkça seçtiği
 * `lrclib_first` korunur; bilinmeyen/bozuk değerler varsayılana düşer.
 */
export function normalizeLyricsSourcePreference(
  value: unknown,
  fromVersion = 0
): LyricsSourcePreference {
  if (value === 'genius_first') return 'genius_first';
  if (value === 'lrc_red_first') return 'lrc_red_first';
  if (value === 'lrclib_only') {
    return fromVersion < 18 ? 'lrclib_first' : 'lrc_red_first';
  }
  if (value === 'lrclib_first') {
    return fromVersion < 18 ? 'lrc_red_first' : 'lrclib_first';
  }
  return 'lrc_red_first';
}

/** "İyi eşleşme" sayılan puan eşiği; üzerindeyse diğer kaynak hiç sorulmaz. */
const LYRICS_STRONG_MATCH = 0.72;
/** Bunun altındaki eşleşme "şüpheli" sayılır (ör. sanatçı hiç tutmuyor). */
const LYRICS_WEAK_MATCH = 0.5;
/** İki kaynak arasında bu kadar fark varsa daha iyi eşleşen kazanır. */
const LYRICS_MATCH_MARGIN = 0.18;
/**
 * Önbellekteki sözü aynı kademede değiştirmek için gereken alaka farkı.
 *
 * Eşik yüksek tutulur: küçük puan oynamaları her açılışta gereksiz ağ isteği
 * ve söz değişimi üretmesin; yalnızca gerçekten alakasız (aynı adlı yabancı
 * şarkı) kayıtlar değiştirilsin.
 */
const LYRICS_BETTER_MATCH_MARGIN = 0.2;
/**
 * Senkron kademesini (kelime ↔ satır ↔ düz) tersine çevirmek için gereken
 * **uçurum** alaka farkı.
 *
 * NEDEN BU KADAR BÜYÜK: kademe hiyerarşisi kullanıcı sözleşmesidir — kelime
 * senkronu varsa satır senkronu asla tercih edilmez. Alaka yalnızca başka bir
 * şarkının sözü gibi bariz yanlış eşleşmeleri elemek için devreye girer; 0.2'lik
 * küçük farklar (sağlayıcıların puan ölçekleri farklı) hiyerarşiyi bozuyordu.
 */
const LYRICS_SYNC_OVERRIDE_MARGIN = 0.45;

interface ResolvedLyrics {
  result: LyricsResult;
  score: number;
}

/**
 * Bir söz sonucunun, aranan parçayla ne kadar uyuştuğunu 0..1 arasında puanlar.
 *
 * `similarity` kelime kümesi örtüşmesine bakar; burada LRCLIB eşleştirmesiyle
 * aynı ağırlıklar kullanılır (sanatçı %65, parça adı %35).
 */
function scoreNamePair(result: { trackName?: string; artistName?: string }, title: string, artist: string): number {
  const { expectedArtist, expectedTrack } = getSearchKeywords(title, artist);
  const artistSim = expectedArtist ? similarity(result.artistName || '', expectedArtist) : 0.8;
  const trackSim = expectedTrack ? similarity(result.trackName || '', expectedTrack) : 0.8;
  return expectedArtist ? artistSim * 0.65 + trackSim * 0.35 : trackSim;
}

function scoreLyricsResult(result: LyricsResult, title: string, artist: string): number {
  return scoreNamePair(result, title, artist);
}

/**
 * Sonuçta gerçek zaman bilgisi var mı? Düz metin sözlerde (yalnızca
 * `plainLyrics`) satır geçişi olmadığı için "senkron kaynak" sayılmaz.
 */
function hasTimedLyrics(result: LyricsResult): boolean {
  if (result.hasWordSync) return true;
  if (typeof result.syncedLyrics === 'string' && result.syncedLyrics.trim().length > 0) return true;
  if (typeof result.ttml === 'string' && result.ttml.trim().length > 0) return true;
  return Array.isArray(result.parsedLines) && result.parsedLines.length > 0;
}

/** lrc.red isabetinden tam `LyricsResult` üretir; belge kullanılabilir değilse null. */
function buildLrcRedResult(hit: LrcRedHit, ttml: string): LyricsResult | null {
  const parsedLines = parseTtml(ttml);
  if (parsedLines.length === 0) return null;

  return {
    id: `lrc-red-${hit.isrc}`,
    trackName: hit.title,
    artistName: hit.artist,
    syncedLyrics: null,
    plainLyrics: null,
    ttml,
    // Belge gerçekten hece zamanlaması taşıyor mu? `lrc:timing="Line"`
    // belgeleri satır satır senkrondur; parser her kelimeyi aynı başlangıç
    // zamanıyla üretir. Yalnızca farklı kelime zamanları "WORD SYNC" sayılır.
    hasWordSync: linesHaveWordTiming(parsedLines),
    parsedLines,
    source: 'lrc.red',
  };
}

/** lrc.red belgesinden düz söz sonucu üretir (zaman bilgisi yok). */
function buildLrcRedPlainResult(
  hit: LrcRedHit,
  plainLyrics: string
): LyricsResult | null {
  if (!plainLyrics.trim()) return null;
  return {
    id: `lrc-red-${hit.isrc}`,
    trackName: hit.title,
    artistName: hit.artist,
    syncedLyrics: null,
    plainLyrics,
    ttml: null,
    hasWordSync: false,
    parsedLines: [],
    source: 'lrc.red',
  };
}

/**
 * Bir lrc.red kaydını kullanılabilir `LyricsResult`a çevirir.
 *
 * Arşivde iki tür belge var:
 * - `sync: word|line` → TTML'den satırlar üretilir (asıl hece senkronu),
 * - `sync: none` → TTML'de zaman yok; satırlar üretilemiyor. Bu belgeler
 *   eskiden `null` dönüyordu ve kullanıcı listeye dokunduğunda hiçbir şey
 *   olmuyordu. Artık `.lrc` dosyasından düz söz olarak yükleniyor.
 */
async function resolveLrcRedCandidate(
  hit: LrcRedHit,
  allCandidates?: LyricsCandidate[]
): Promise<LyricsResult | null> {
  const info: LrcRedInfo | null = await fetchLrcRedInfo(hit.isrc);
  const wantsPlain = info?.sync === 'none';

  if (!wantsPlain) {
    const ttml = await fetchLrcRedTtml(hit.isrc);
    if (ttml) {
      const result = buildLrcRedResult(hit, ttml);
      if (result) return { ...result, candidates: allCandidates };
      // Zamanlama ilan edilmiş ama satır çıkmadı: düz metne düş.
      const plainFromTtml = parseTtmlPlainText(ttml);
      const plainResult = plainFromTtml ? buildLrcRedPlainResult(hit, plainFromTtml) : null;
      if (plainResult) return { ...plainResult, candidates: allCandidates };
    }
  }

  const plainLyrics = await fetchLrcRedPlainLyrics(hit.isrc);
  const plainResult = plainLyrics ? buildLrcRedPlainResult(hit, plainLyrics) : null;
  return plainResult ? { ...plainResult, candidates: allCandidates } : null;
}

/** Bir lrc.red adayı ve arşiv üst verisi. */
interface LrcRedEntry {
  hit: LrcRedHit;
  score: number;
  info: LrcRedInfo | null;
}

/** Sonuç hece (kelime) zamanlaması taşıyor mu? */
function hasWordTiming(result: LyricsResult): boolean {
  /*
   * Eski kontrol "herhangi bir satırda `words` dizisi var mı" idi. lrc.red'in
   * `lrc:timing="Line"` belgelerinde parser satırı kelimelere böldüğü için bu
   * kontrol yanlışlıkla TRUE dönüyor, satır senkronlu lrc.red sonucu gerçek
   * hece senkronlu LRCLIB sonucunun önüne geçiyordu. Artık kelimelerin
   * gerçekten farklı başlangıç zamanları olması gerekir.
   */
  if (Array.isArray(result.parsedLines) && result.parsedLines.length > 0) {
    if (linesHaveWordTiming(result.parsedLines)) return true;
    // Parser bu kaynak için kelime dizisi üretmiyorsa (ör. sunucu
    // `hasWordSync` işaretli ama yalnızca LRC satırları var) sağlayıcının
    // kendi işaretine güvenilir. lrc.red'in satır senkronlu belgelerinde ise
    // parser aynı zamanlı kelimeler üretir; yukarıdaki kontrol onları eler.
    const parserProducedWords = result.parsedLines.some(
      (line) => !!line.words && line.words.length > 0
    );
    if (parserProducedWords) return false;
  }
  // Satırlar yoksa veya parser kelime üretmediyse kaydın işaretine güvenilir.
  return !!result.hasWordSync;
}

/**
 * Söz sonucunun kalite kademesi (küçük = daha iyi).
 *
 * Sabit sıra:
 * 1. lrc.red hece senkronu
 * 2. LRCLIB hece senkronu
 * 3. lrc.red satır senkronu
 * 4. LRCLIB satır senkronu
 * 5. Genius düz metin
 * 6. lrc.red düz metin
 * 7. LRCLIB düz metin
 *
 * Aynı kademedeki iki sonuç eşleşme puanıyla ayrılır. Kaynak tercihi yalnızca
 * lrc.red ↔ LRCLIB ikililerinin sırasını çevirebilir; Genius her zaman düz
 * metinlerin en üstünde kalır, çünkü bölüm başlıkları ve satır düzeni daha
 * okunaklıdır. `genius_first` ayrı ele alınır: yalnızca güçlü bir Genius
 * eşleşmesi sıralamayı geçersiz kılar.
 */
function lyricsQualityRank(result: LyricsResult, lrclibFirst: boolean): number {
  const isLrcRed = result.source === 'lrc.red';
  const isLrclib = result.source === 'lrclib';

  if (hasWordTiming(result)) {
    if (isLrcRed) return lrclibFirst ? 2 : 1;
    if (isLrclib) return lrclibFirst ? 1 : 2;
    return 3;
  }
  if (hasTimedLyrics(result)) {
    if (isLrcRed) return lrclibFirst ? 4 : 3;
    if (isLrclib) return lrclibFirst ? 3 : 4;
    return 4;
  }
  if (result.source === 'genius') return 5;
  if (isLrcRed) return lrclibFirst ? 7 : 6;
  if (isLrclib) return lrclibFirst ? 6 : 7;
  return 5;
}

/**
 * Bir söz sonucunun kalite kademesi (küçük = daha iyi).
 *
 * Otomatik aramada kaynakların birbirini geçmesini engellemek için kullanılır:
 * yalnızca **daha üst kademe** sonuç mevcut kaydın yerine yazılır.
 */
export function lyricsResultQualityRank(
  result: LyricsResult,
  lrclibFirst = false
): number {
  return lyricsQualityRank(result, lrclibFirst);
}

/**
 * Senkron kademesi: 0 = kelime (hece) senkronu, 1 = satır senkronu, 2 = düz.
 *
 * Hiyerarşinin **tek** kaynağı budur. Kaynak tercihinin (lrc.red ↔ LRCLIB)
 * yalnızca aynı kademedeki iki sonuç arasında söz hakkı vardır: kelime
 * senkronlu LRCLIB sonucu, satır senkronlu lrc.red sonucunun gerisinde kalmaz.
 */
export function lyricsSyncTierOf(result: LyricsResult | null | undefined): number {
  if (!result) return 2;
  if (hasWordTiming(result)) return 0;
  if (hasTimedLyrics(result)) return 1;
  return 2;
}

/**
 * Otomatik aramada gelen sonuç, önbellekteki kaydın yerine yazılmalı mı?
 *
 * Kurallar, önem sırasıyla:
 * 1. Kullanıcının elle seçtiği söz **asla** ezilmez.
 * 2. **Senkron kademesi kazanır.** Kelime senkronu > satır senkronu > düz metin.
 *    Alaka yalnızca *uçurum* kadar kötüyse (başka şarkı) kademeyi çevirebilir;
 *    küçük puan farkları hiyerarşiyi bozamaz. Bu kural olmadan, önbellekteki
 *    satır senkronlu kayıt "biraz daha alakalı" göründüğü için kelime senkronlu
 *    doğru kaydı engelliyordu.
 * 3. Aynı kademede kaynak tercihi (lrc.red ↔ LRCLIB) geçerlidir; ancak mevcut
 *    kayıt belirgin biçimde daha alakalıysa (yanlış eşleşme) korunur.
 * 4. Aynı kademe + aynı sıra: yalnızca belirgin alaka farkı yazmayı tetikler.
 */
export function shouldUpgradeLyrics(
  existing: LyricsResult | null | undefined,
  incoming: LyricsResult,
  lrclibFirst = false,
  expected?: { title?: string; artist?: string }
): boolean {
  if (!existing) return true;
  if (existing.isUserSelected) return false;

  const incomingRank = lyricsResultQualityRank(incoming, lrclibFirst);
  const existingRank = lyricsResultQualityRank(existing, lrclibFirst);
  const incomingTier = lyricsSyncTierOf(incoming);
  const existingTier = lyricsSyncTierOf(existing);

  const hasScore = !!expected?.title;
  const gap = hasScore
    ? scoreLyricsResult(incoming, expected!.title!, expected?.artist ?? '') -
      scoreLyricsResult(existing, expected!.title!, expected?.artist ?? '')
    : 0;

  // (2) Farklı senkron kademesi: kademe belirleyici.
  if (incomingTier !== existingTier) {
    if (!hasScore) return incomingTier < existingTier;
    if (incomingTier < existingTier) {
      // Daha iyi senkron; yalnızca mevcut kayıt uçurum kadar daha alakalıysa vazgeç.
      return gap > -LYRICS_SYNC_OVERRIDE_MARGIN;
    }
    // Daha kötü senkron; yalnızca uçurum kadar daha alakalıysa kabul et.
    return gap >= LYRICS_SYNC_OVERRIDE_MARGIN;
  }

  // (3) Aynı kademe, farklı kaynak sırası: tercih geçerli, ama yanlış eşleşme korunmaz.
  if (incomingRank !== existingRank) {
    if (hasScore) {
      if (gap <= -LYRICS_SYNC_OVERRIDE_MARGIN) return false;
      // Önbellekteki kayıt belirgin biçimde daha alakasızsa (yanlış eşleşme)
      // kaynak sırası ne olursa olsun doğru sonuç yazılır.
      if (gap >= LYRICS_BETTER_MATCH_MARGIN) return true;
    }
    return incomingRank < existingRank;
  }

  // (4) Aynı kademe ve sıra: yalnızca belirgin alaka farkı.
  return hasScore && gap >= LYRICS_BETTER_MATCH_MARGIN;
}

/**
 * Aday seçimi: senkron kademesi belirleyici, alaka yalnızca ayıklama yapar.
 *
 * Eski hata: seçim, en yüksek alaka puanına göre daraltılmış bir havuzda
 * yapılıyordu. İki sağlayıcının puan ölçekleri farklı olduğu için satır
 * senkronlu lrc.red sonucu "biraz daha alakalı" görünüp kelime senkronlu
 * LRCLIB sonucunu havuz dışında bırakabiliyordu. Kullanıcının bildirdiği
 * "kelime senkronu varken satır senkronu seçiliyor" hatası buydu.
 *
 * Yeni kural: yalnızca **belirgin biçimde alakasız** (başka şarkı) adaylar
 * elenir; kalanlar arasında önce kademe (kelime > satır > düz), sonra puan
 * konuşur. Kademe hiyerarşisi böylece garanti altına alınır.
 */
function pickBestRanked(
  results: ResolvedLyrics[],
  lrclibFirst: boolean
): ResolvedLyrics | null {
  if (results.length === 0) return null;

  // Zayıf eşleşme eşiğinin altındaki adaylar yalnızca **hiç** makul aday
  // yoksa değerlendirilir; aksi halde başka bir şarkının kelime senkronu doğru
  // şarkının satır senkronunun önüne geçebilirdi.
  const meaningful = results.filter((candidate) => candidate.score >= LYRICS_WEAK_MATCH);
  const pool = meaningful.length > 0 ? meaningful : results;

  let best: ResolvedLyrics | null = null;
  let bestRank = Infinity;
  for (const candidate of pool) {
    const rank = lyricsQualityRank(candidate.result, lrclibFirst);
    if (rank < bestRank || (rank === bestRank && best !== null && candidate.score > best.score)) {
      best = candidate;
      bestRank = rank;
    }
  }
  return best;
}

/** lrc.red adayından zamanlı (TTML) sonuç üretir; belge yoksa null. */
async function loadLrcRedTimed(entry: LrcRedEntry): Promise<ResolvedLyrics | null> {
  const ttml = await fetchLrcRedTtml(entry.hit.isrc);
  if (!ttml) return null;
  const result = buildLrcRedResult(entry.hit, ttml);
  return result ? { result, score: entry.score } : null;
}

/** lrc.red adayından düz metin sonucu üretir. */
async function loadLrcRedPlain(entry: LrcRedEntry): Promise<ResolvedLyrics | null> {
  const plain = await fetchLrcRedPlainLyrics(entry.hit.isrc);
  if (!plain) return null;
  const result = buildLrcRedPlainResult(entry.hit, plain);
  return result ? { result, score: entry.score } : null;
}

/**
 * 7 kademeli sabit hiyerarşiyle çevrimiçi söz seçer.
 *
 * lrc.red araması ile LRCLIB araması paralel yürür; lrc.red adaylarının üst
 * verisi de paralel okunur. Zamanlı bir sonuç bulunduğu anda düz metin
 * kaynaklarına hiç inilmez — böylece senkron söz varken düz metne düşülmez.
 */
async function fetchByQualityOrder(
  title: string,
  artist: string,
  preference: LyricsSourcePreference,
  duration?: number
): Promise<ResolvedLyrics | null> {
  const lrclibFirst = preference === 'lrclib_first';

  const [lrcHits, lrclibRes] = await Promise.all([
    searchLrcRed(title, artist, { duration }).catch(() => [] as LrcRedHit[]),
    searchLrclib(title, artist, duration).catch(() => null),
  ]);

  const lrclibChoice: ResolvedLyrics | null = lrclibRes
    ? { result: lrclibRes, score: scoreLyricsResult(lrclibRes, title, artist) }
    : null;

  // Kullanıcı LRCLIB'i öne aldıysa ve LRCLIB zaten hece senkronu veriyorsa
  // sıranın en üstü odur: lrc.red TTML'ini indirmeye gerek yok.
  if (lrclibFirst && lrclibChoice && hasWordTiming(lrclibChoice.result)) {
    return lrclibChoice;
  }

  /*
   * Aynı adı taşıyan farklı kayıtları (ör. yabancı bir şarkı) burada eleriz:
   *   • başlığında yerelde OLMAYAN bir sürüm belirteci (remix/live/acoustic…)
   *     taşıyan aday başka bir kayıttır; hece senkronlu olması onu doğru yapmaz
   *     (kullanıcının bildirdiği "alakasız söz" hatası buydu),
   *   • süresi belirgin biçimde farklı aday başka bir şarkıdır; adı ne kadar
   *     benzerse benzesin elenir. Eskiden yalnızca puanı düşürülüyordu ve hece
   *     senkronlu yanlış kayıt doğru şarkının önüne geçebiliyordu.
   */
  const rankedHits = lrcHits
    .filter((hit) => !hasUnrequestedVersion(hit.title, title))
    .filter((hit) => !isDurationMismatch(duration, hit.duration))
    .map((hit) => ({ hit, score: scoreLrcRedHit(hit, title, artist, duration) }))
    .filter((entry) => entry.score >= LYRICS_WEAK_MATCH)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  // `sync: none` belgelerinde TTML indirmek boşa trafiktir; düz metin
  // kademesine kadar onları bekletiyoruz.
  const hitInfos = await Promise.allSettled(
    rankedHits.map((entry) => fetchLrcRedInfo(entry.hit.isrc))
  );
  const entries: LrcRedEntry[] = rankedHits.map((entry, index) => {
    const settled = hitInfos[index];
    return {
      ...entry,
      info: settled && settled.status === 'fulfilled' ? settled.value : null,
    };
  });

  const timedEntries = entries.filter((entry) => entry.info?.sync !== 'none');
  const timed: ResolvedLyrics[] = [];

  // Hece/satır senkronu bilinen adaylar önce denenir. Üst veri alınamayan
  // adaylarda TTML indirilip sonucun kendisinden sınıflandırılır; ilk zamanlı
  // sonuç bulununca kalanlar indirilmez (boşa trafik yok).
  const knownWord = timedEntries.filter((entry) => entry.info?.sync === 'word');
  const unknown = timedEntries.filter(
    (entry) => !entry.info || entry.info.sync === 'unknown'
  );
  const knownLine = timedEntries.filter((entry) => entry.info?.sync === 'line');

  async function firstTimed(candidates: LrcRedEntry[]): Promise<ResolvedLyrics | null> {
    for (const entry of candidates) {
      const resolved = await loadLrcRedTimed(entry);
      if (resolved) return resolved;
    }
    return null;
  }

  const knownWordResult = await firstTimed(knownWord);
  if (knownWordResult) timed.push(knownWordResult);

  if (timed.length === 0) {
    let fallbackLine: ResolvedLyrics | null = null;
    for (const entry of unknown) {
      const resolved = await loadLrcRedTimed(entry);
      if (!resolved) continue;
      if (hasWordTiming(resolved.result)) {
        timed.push(resolved);
        break;
      }
      if (!fallbackLine) fallbackLine = resolved;
    }
    if (timed.length === 0 && fallbackLine) timed.push(fallbackLine);
  }

  if (timed.length === 0) {
    const knownLineResult = await firstTimed(knownLine);
    if (knownLineResult) timed.push(knownLineResult);
  }

  if (lrclibChoice && hasTimedLyrics(lrclibChoice.result)) timed.push(lrclibChoice);

  const timedBest = pickBestRanked(timed, lrclibFirst);
  if (timedBest) return timedBest;

  // Zamanlı sonuç yok: Genius düz metni → lrc.red düz → LRCLIB düz.
  const plain: ResolvedLyrics[] = [];
  let geniusCandidate: ResolvedLyrics | null = null;

  const geniusRes = await searchGenius(title, artist);
  if (geniusRes) {
    geniusCandidate = {
      result: geniusRes,
      score: scoreLyricsResult(geniusRes, title, artist),
    };
    if (geniusCandidate.score >= LYRICS_WEAK_MATCH) plain.push(geniusCandidate);
  }

  const plainSettled = await Promise.allSettled(entries.map((entry) => loadLrcRedPlain(entry)));
  for (const settled of plainSettled) {
    if (settled.status === 'fulfilled' && settled.value) plain.push(settled.value);
  }

  if (lrclibChoice) plain.push(lrclibChoice);

  const plainBest = pickBestRanked(plain, lrclibFirst);
  if (plainBest) return plainBest;

  // Eşik altı sonuçlarla kullanıcıyı sözsüz bırakma: en iyi çabayı döndür.
  return geniusCandidate ?? lrclibChoice ?? null;
}

/**
 * Çevrimiçi söz arar.
 *
 * Varsayılan sıra: lrc.red hece → LRCLIB hece → lrc.red satır → LRCLIB satır
 * → Genius düz → lrc.red düz → LRCLIB düz. `genius_first` seçiliyse güçlü bir
 * Genius eşleşmesi bu sıranın önüne geçer; aksi hâlde yine hiyerarşi uygulanır.
 */
export async function fetchLyricsOnline(
  title: string,
  artist = '',
  preference: LyricsSourcePreference = 'lrc_red_first',
  duration?: number
): Promise<LyricsResult | null> {
  if (preference === 'genius_first') {
    const geniusRes = await searchGenius(title, artist);
    const geniusScore = geniusRes ? scoreLyricsResult(geniusRes, title, artist) : -1;
    if (geniusRes && geniusScore >= LYRICS_STRONG_MATCH) return geniusRes;

    const fallback = await fetchByQualityOrder(title, artist, 'lrc_red_first', duration);
    if (fallback && (!geniusRes || fallback.score >= geniusScore + LYRICS_MATCH_MARGIN)) {
      return fallback.result;
    }
    return geniusRes ?? fallback?.result ?? null;
  }

  const chosen = await fetchByQualityOrder(title, artist, preference, duration);
  return chosen?.result ?? null;
}

/**
 * Kullanıcı elle arama yaptığında veya alternatifleri görmek istediğinde
 * tüm adayları (LRCLIB senkronize/düz sonuçları en üstte, Genius sonuçları altta) toplar.
 */
export async function searchAllCandidates(query: string, artist = ''): Promise<LyricsCandidate[]> {
  const candidates: LyricsCandidate[] = [];
  const seenIds = new Set<string>();
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return [];

  // 0. lrc.red: Apple Music TTML, hece senkronlu. Listede en üstte durur.
  //
  // Adayların senkron rozetleri arşiv üst verisinden (`sync` alanı) okunur;
  // aksi halde `lrc:timing="Line"` belgeleri de "WORD SYNC" görünüyordu.
  // Üst veri istekleri LRCLIB/Genius aramalarıyla paralel yürür, bu yüzden
  // listeyi ekstra beklemez.
  let lrcHits: LrcRedHit[] = [];
  let lrcInfosPromise: Promise<PromiseSettledResult<LrcRedInfo | null>[]> | null = null;
  try {
    const hits = await searchLrcRed(trimmedQuery, artist);
    lrcHits = hits.slice(0, 6);
    if (lrcHits.length > 0) {
      lrcInfosPromise = Promise.allSettled(lrcHits.map((hit) => fetchLrcRedInfo(hit.isrc)));
    }
  } catch (e) {
    console.warn('lrc.red candidate search error:', e);
  }

  // 1. LRCLIB Sonuçları
  try {
    const { expectedArtist, expectedTrack, cleanedFullTitle } = getSearchKeywords(trimmedQuery, artist);
    const strategies: Record<string, string>[] = [
      { q: trimmedQuery },
    ];

    if (expectedArtist && expectedTrack) {
      strategies.push({ track_name: expectedTrack, artist_name: expectedArtist });
      strategies.push({ q: `${expectedArtist} ${expectedTrack}` });
    }
    if (cleanedFullTitle && cleanedFullTitle !== trimmedQuery) {
      strategies.push({ q: cleanedFullTitle });
    }
    if (expectedTrack && expectedTrack !== trimmedQuery) {
      strategies.push({ q: expectedTrack });
    }
    const cleanArtist = cleanYouTubeTitle(artist);
    if (cleanArtist && cleanArtist !== 'Local Audio' && cleanArtist !== 'Bilinmeyen Sanatçı') {
      strategies.push({ q: `${cleanArtist} ${trimmedQuery}` });
    }
    const norm = normalise(trimmedQuery);
    if (norm && norm !== trimmedQuery.toLowerCase()) {
      strategies.push({ q: norm });
    }

    for (const params of strategies) {
      const searchUrl = buildLrclibSearchUrl(params);
      let res: Response;
      try {
        res = await fetch(searchUrl, {
          headers: LRCLIB_HEADERS,
        });
      } catch {
        continue;
      }

      if (res.status === 503) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        try {
          res = await fetch(searchUrl, {
            headers: LRCLIB_HEADERS,
          });
        } catch {
          continue;
        }
      }

      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data)) {
        for (const r of data) {
          const cid = `lrclib-${r.id}`;
          if (!seenIds.has(cid)) {
            seenIds.add(cid);
            const hasWord = rawHasWordTiming(r);
            candidates.push({
              id: cid,
              trackName: r.trackName,
              artistName: r.artistName,
              albumName: r.albumName || '',
              duration: r.duration || 0,
              hasSynced: !!r.syncedLyrics || hasWord,
              hasWordSync: hasWord,
              syncedLyrics: r.syncedLyrics || null,
              plainLyrics: r.plainLyrics || null,
              lyricsfile: r.lyricsfile || null,
              source: 'lrclib',
            });
          }
        }
      }
      if (candidates.filter((c) => c.hasSynced).length >= 10) break;
    }
  } catch (e) {
    console.warn('LRCLIB candidate search error:', e);
  }

  // 2. Genius Adayları (Seçenek olarak listeye ekle)
  try {
    const searchUrl = `https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(trimmedQuery)}`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    if (res.ok) {
      const data = await res.json();
      const songSection = data?.response?.sections?.find((s: any) => s.type === 'song');
      if (songSection?.hits) {
        for (const h of songSection.hits) {
          const hit = h.result;
          const cid = `genius-${hit.id}`;
          if (!seenIds.has(cid)) {
            seenIds.add(cid);
            candidates.push({
              id: cid,
              trackName: hit.title,
              artistName: hit.primary_artist?.name || 'Genius',
              hasSynced: false,
              source: 'genius',
              geniusUrl: hit.url,
            });
          }
        }
      }
    }
  } catch (e) {
    console.warn('Genius candidate search error:', e);
  }

  // lrc.red adayları (rozetler üst veriden) — sıralama zaten kaynak/word-sync
  // ağırlığına göre yapıldığı için burada sona eklenmeleri sorun değil.
  if (lrcHits.length > 0) {
    const settled = lrcInfosPromise
      ? await lrcInfosPromise.catch(() => [] as PromiseSettledResult<LrcRedInfo | null>[])
      : [];
    lrcHits.forEach((hit, index) => {
      const cid = `lrc-red-${hit.isrc}`;
      if (seenIds.has(cid)) return;
      seenIds.add(cid);

      const result = settled[index];
      const info = result?.status === 'fulfilled' ? result.value : null;
      const sync = info?.sync ?? 'unknown';
      candidates.push({
        id: cid,
        trackName: hit.title,
        artistName: hit.artist,
        albumName: hit.album || '',
        duration: hit.duration || 0,
        // `none`: zamanlama yok, yalnızca düz söz. `unknown`: üst veri
        // alınamadı; iyimser davranıp senkron varsayıyoruz.
        hasSynced: sync !== 'none',
        hasWordSync: sync === 'word',
        source: 'lrc.red',
        isrc: hit.isrc,
      });
    });
  }

  // Hece senkronlu sonuçlar üstte; eşitlikte kaynak sırası lrc.red → LRCLIB →
  // Genius. Sağlayıcı sayısı arttıkça liste bu sırayla okunabilir kalır.
  const sourceRank: Record<LyricsCandidate['source'], number> = {
    'lrc.red': 0,
    lrclib: 1,
    genius: 2,
  };
  candidates.sort((a, b) => {
    const aWord = a.hasWordSync ? 3 : a.hasSynced ? 2 : 1;
    const bWord = b.hasWordSync ? 3 : b.hasSynced ? 2 : 1;
    if (aWord !== bWord) {
      return bWord - aWord;
    }
    if (a.source !== b.source) {
      return sourceRank[a.source] - sourceRank[b.source];
    }
    return 0;
  });

  return candidates;
}

/**
 * Kullanıcı listeden bir adaya dokunduğunda o adayı tam LyricsResult nesnesine dönüştürür.
 */
export async function resolveCandidateToLyricsResult(
  candidate: LyricsCandidate,
  allCandidates?: LyricsCandidate[]
): Promise<LyricsResult | null> {
  if (candidate.source === 'lrc.red') {
    if (!candidate.isrc) return null;
    return resolveLrcRedCandidate(
      {
        isrc: candidate.isrc,
        title: candidate.trackName,
        artist: candidate.artistName,
        album: candidate.albumName,
        duration: candidate.duration,
      },
      allCandidates
    );
  }

  if (candidate.source === 'lrclib') {
    let synced = candidate.syncedLyrics || null;
    let plain = candidate.plainLyrics || null;
    let lyricsfile = candidate.lyricsfile || null;
    let hasWordSync = !!candidate.hasWordSync;

    if (!synced && !plain && !lyricsfile) {
      const rawId = candidate.id.replace('lrclib-', '');
      try {
        const res = await fetch(`https://lrclib.net/api/get/${rawId}`, {
          headers: LRCLIB_HEADERS,
        });
        if (res.ok) {
          const d = await res.json();
          synced = d.syncedLyrics || null;
          plain = d.plainLyrics || null;
          lyricsfile = d.lyricsfile || null;
          hasWordSync = rawHasWordTiming(d);
        }
      } catch {}
    }

    const parsedLines = parseAnySyncedLyrics(lyricsfile, synced);
    const actuallyHasWords = hasWordSync || linesHaveWordTiming(parsedLines);

    return {
      id: candidate.id,
      trackName: candidate.trackName,
      artistName: candidate.artistName,
      syncedLyrics: synced,
      plainLyrics: plain,
      lyricsfile,
      hasWordSync: actuallyHasWords,
      parsedLines,
      source: 'lrclib',
      candidates: allCandidates,
    };
  }

  if (candidate.source === 'genius' && candidate.geniusUrl) {
    const plainLyrics = await fetchGeniusLyricsByUrl(candidate.geniusUrl);
    if (!plainLyrics || plainLyrics.length < 10) return null;
    return {
      id: candidate.id,
      trackName: candidate.trackName,
      artistName: candidate.artistName,
      syncedLyrics: null,
      plainLyrics,
      parsedLines: [],
      source: 'genius',
      candidates: allCandidates,
    };
  }

  return null;
}
