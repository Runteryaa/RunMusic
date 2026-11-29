import type * as MediaLibrary from 'expo-media-library/legacy';

import { cleanArtistName, cleanTrackTitle, isPlaceholderArtist } from './displayNames';
import { getSearchKeywords } from './lyricsService';

/**
 * Parça görünen bilgisi — kütüphane, çalma listeleri ve kuyruk için TEK
 * kaynak.
 *
 * NEDEN: aynı "temizlenmiş başlık + sanatçı" hesabı daha önce kütüphane
 * ekranında ve sanatçı sayfasında ayrı ayrı yazılmıştı. Çalma listeleri de
 * eklendiğinde üçüncü bir kopya çıkmasın diye buraya taşındı.
 *
 * Kullanıcı etiketi varsa dosya adı ASLA ayrıştırılmaz: büyük kütüphanelerde
 * açılıştaki en pahalı adım bu şekilde atlanır.
 */

export interface TrackDisplayMetadata {
  title?: string;
  artist?: string;
  artwork?: string;
}

export type TrackMetadataMap = Record<string, TrackDisplayMetadata | undefined>;
export type TrackArtworkMap = Record<string, string | undefined>;

export interface TrackDisplayInfo {
  title: string;
  artist: string;
}

export interface PlayableQueueTrack {
  id: string;
  url: string;
  title: string;
  artist: string;
  artwork?: string;
  duration?: number;
}

export function getTrackDisplayInfo(
  asset: Pick<MediaLibrary.Asset, 'id' | 'uri' | 'filename' | 'duration'>,
  metadataMap: TrackMetadataMap
): TrackDisplayInfo {
  const meta = metadataMap[asset.id] || metadataMap[asset.uri];
  const metaTitle = meta?.title?.trim() || '';
  const rawMetaArtist = meta?.artist?.trim() || '';
  const metaArtist = isPlaceholderArtist(rawMetaArtist)
    ? ''
    : cleanArtistName(rawMetaArtist);

  if (metaTitle && metaArtist) {
    return { title: cleanTrackTitle(metaTitle, metaArtist), artist: metaArtist };
  }

  const keywords = getSearchKeywords(asset.filename);
  const keywordArtist = isPlaceholderArtist(keywords.expectedArtist)
    ? ''
    : cleanArtistName(keywords.expectedArtist);
  const artist = metaArtist || keywordArtist;
  const rawTitle = metaTitle || keywords.expectedTrack || asset.filename;
  return { title: cleanTrackTitle(rawTitle, artist), artist };
}

/** Bir medya öğesini kuyruk parçasına dönüştürür (ortak alanlar). */
export function buildQueueTrack(
  asset: Pick<MediaLibrary.Asset, 'id' | 'uri' | 'filename' | 'duration'>,
  metadataMap: TrackMetadataMap,
  artworkMap: TrackArtworkMap
): PlayableQueueTrack {
  const info = getTrackDisplayInfo(asset, metadataMap);
  return {
    id: asset.id,
    url: asset.uri,
    title: info.title,
    artist: info.artist,
    artwork: metadataMap[asset.id]?.artwork || artworkMap[asset.id] || undefined,
    duration: asset.duration,
  };
}
