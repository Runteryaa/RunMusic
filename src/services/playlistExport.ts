/**
 * İndirilen şarkıları dışa aktarma (M3U8 / CSV / TXT).
 *
 * NEDEN: Kullanıcı indirdiği şarkıları başka bir servise (YouTube Music,
 * Spotify vb.) taşımak istiyor. Doğrudan API entegrasyonu OAuth + günlük kota
 * gerektirdiği için ilk adım, her servisin içe aktarabildiği düz dosyalar
 * üretmek.
 *
 * Bu modül SAF: dosya sistemi, ağ veya React Native API'si kullanmaz. Dosyayı
 * yazma/paylaşma işi `playlistExportFile.ts` içinde. Böylece biçimlendirme
 * kuralları cihazsız doğrulanabilir.
 */

import { cleanTrackFields } from './displayNames';
import type { DownloadTask } from '../types/download';

export type PlaylistExportFormat = 'm3u8' | 'csv' | 'txt';

export const PLAYLIST_EXPORT_FORMATS: PlaylistExportFormat[] = ['m3u8', 'csv', 'txt'];

export interface ExportEntry {
  title: string;
  artist: string;
  album?: string;
  /** Saniye. Bilinmiyorsa undefined. */
  duration?: number;
}

/** Metadata haritasından yalnızca ihtiyaç duyduğumuz alanlar. */
export type ExportMetadataMap = Record<
  string,
  { title?: string; artist?: string; album?: string; duration?: number } | undefined
>;

const CSV_HEADER = ['Title', 'Artist', 'Album', 'Duration (s)'];

/**
 * Bir görevin verisini metadata düzenlemeleriyle birleştirir.
 *
 * Kullanıcı düzenlemesi (metadataMap) her zaman önce gelir; görev alanları
 * yalnızca eksik olanları doldurur. Bu, uygulamanın genel kuralıyla aynı.
 */
function collectTaskFields(
  task: DownloadTask,
  metadataMap: ExportMetadataMap
): ExportEntry | null {
  const ids = [task.id, task.mediaLibraryAssetId, `local_${task.id}`, task.localFileUri].filter(
    (value): value is string => Boolean(value)
  );

  let meta: { title?: string; artist?: string; album?: string; duration?: number } | undefined;
  for (const id of ids) {
    const candidate = metadataMap[id];
    if (!candidate) continue;
    meta = { ...candidate, ...meta };
  }

  const rawTitle = meta?.title || task.title;
  const rawArtist = meta?.artist || task.artist;
  const cleaned = cleanTrackFields(rawTitle, rawArtist);

  const title = (meta?.title || cleaned.title || rawTitle || '').trim();
  const artist = (meta?.artist || cleaned.artist || rawArtist || '').trim();

  if (!title && !artist) return null;

  const albumRaw = (meta?.album || '').replace(/\s+/g, ' ').trim();
  const durationValue = meta?.duration ?? task.duration;
  const duration =
    typeof durationValue === 'number' && Number.isFinite(durationValue) && durationValue > 0
      ? Math.round(durationValue)
      : undefined;

  return {
    title: title || artist,
    artist,
    album: albumRaw || undefined,
    duration,
  };
}

/** Tekilleştirme anahtarı: büyük/küçük harf ve fazla boşluk duyarsız. */
function entryKey(entry: ExportEntry): string {
  return `${entry.artist}\u0000${entry.title}`
    .toLocaleLowerCase('tr')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tamamlanan indirmeleri dışa aktarılabilir, tekilleştirilmiş listeye çevirir.
 *
 * - Yalnızca `status === 'completed'` görevler alınır (yarım/başarısız indirme
 *   başka servise taşınmamalı).
 * - Aynı sanatçı + şarkı ikinci kez eklenmez; ilk (en eski) indirme korunur,
 *   böylece liste indirildiği sırayı izler.
 * - Sıra `completedAt` (yoksa `createdAt`) artan. Deterministik.
 */
export function buildExportEntries(
  tasks: DownloadTask[],
  metadataMap: ExportMetadataMap = {}
): ExportEntry[] {
  const completed = tasks
    .filter((task) => task.status === 'completed')
    .slice()
    .sort((a, b) => {
      const left = a.completedAt ?? a.createdAt ?? 0;
      const right = b.completedAt ?? b.createdAt ?? 0;
      if (left !== right) return left - right;
      return a.id.localeCompare(b.id);
    });

  const seen = new Set<string>();
  const entries: ExportEntry[] = [];

  for (const task of completed) {
    const entry = collectTaskFields(task, metadataMap);
    if (!entry) continue;
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }

  return entries;
}

/** CSV alanı: hem tırnak hem satır sonu güvenli. */
function csvField(value: string): string {
  const needsQuotes = /[",\r\n]/.test(value);
  const escaped = value.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

/**
 * M3U8 (genişletilmiş M3U) çıktısı.
 *
 * Süre bilinmiyorsa `-1` yazılır — oynatıcılar bunu "bilinmiyor" sayar.
 * Yerel dosya yolu yazılmaz: liste başka bir cihazda/serviste kullanılacak.
 */
export function formatM3U8(entries: ExportEntry[]): string {
  const lines = ['#EXTM3U'];
  for (const entry of entries) {
    const duration = entry.duration ?? -1;
    const label = entry.artist ? `${entry.artist} - ${entry.title}` : entry.title;
    lines.push(`#EXTINF:${duration},${label.replace(/[\r\n]+/g, ' ')}`);
    lines.push(label.replace(/[\r\n]+/g, ' '));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * CSV çıktısı — başta UTF-8 BOM.
 *
 * BOM olmadan Excel (Türkçe yerel ayarda) "ş, ğ, ı" karakterlerini bozar;
 * içe aktarma servisleri de dosyayı UTF-8 olarak tanımak için bunu bekler.
 * Satır sonları CRLF: Excel ve Windows araçları için en uyumlu seçim.
 */
export function formatCsv(entries: ExportEntry[]): string {
  const rows: string[] = [CSV_HEADER.map(csvField).join(',')];
  for (const entry of entries) {
    rows.push(
      [
        csvField(entry.title),
        csvField(entry.artist),
        csvField(entry.album ?? ''),
        entry.duration != null ? String(entry.duration) : '',
      ].join(',')
    );
  }
  return `\ufeff${rows.join('\r\n')}\r\n`;
}

/**
 * Düz metin: satır başına `Sanatçı - Şarkı`.
 *
 * TuneMyMusic / Soundiiz'in "metin olarak içe aktar" akışı bu biçimi bekler.
 */
export function formatTxt(entries: ExportEntry[]): string {
  return `${entries
    .map((entry) => (entry.artist ? `${entry.artist} - ${entry.title}` : entry.title))
    .map((line) => line.replace(/[\r\n]+/g, ' '))
    .join('\n')}\n`;
}

export function formatPlaylistExport(
  entries: ExportEntry[],
  format: PlaylistExportFormat
): string {
  switch (format) {
    case 'csv':
      return formatCsv(entries);
    case 'txt':
      return formatTxt(entries);
    case 'm3u8':
    default:
      return formatM3U8(entries);
  }
}

export const PLAYLIST_EXPORT_MIME: Record<PlaylistExportFormat, string> = {
  m3u8: 'audio/x-mpegurl',
  csv: 'text/csv',
  txt: 'text/plain',
};

export const PLAYLIST_EXPORT_EXTENSION: Record<PlaylistExportFormat, string> = {
  m3u8: 'm3u8',
  csv: 'csv',
  txt: 'txt',
};

/**
 * Dosya adı: tarih damgalı ve ASCII.
 *
 * Dosya adı paylaşım hedeflerinde (Drive, e-posta eki) sorunsuz görünsün diye
 * Türkçe karakter kullanılmaz.
 */
export function buildExportFileName(
  format: PlaylistExportFormat,
  date: Date = new Date()
): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `runmusic-downloads-${year}-${month}-${day}.${PLAYLIST_EXPORT_EXTENSION[format]}`;
}
