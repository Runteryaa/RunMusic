import TrackPlayer, { type Track } from 'react-native-track-player';
import { getArtworkAsync } from '../../modules/audio-artwork/src';
import { useStore } from '../store/useStore';
import { useRemoteConnectStore } from '../store/useRemoteConnectStore';
import { resolveDisplayMetadata } from './displayMetadata';
import { localFileExists } from './artworkFiles';

/**
 * Active-track artwork resolution.
 *
 * The media notification/lock screen may need a cover while the player UI is
 * unmounted in the background. Resolve and cache artwork for the CURRENT track
 * only; queued tracks must not keep their own decoded artwork/notification
 * metadata alive. The next track is resolved when it actually becomes active.
 */

let inFlightKey: string | null = null;
let inFlightPromise: Promise<string | null> | null = null;

function resolveTrackKey(track: Track | null | undefined): string {
  if (!track) return '';
  const rawId = String(track.id ?? '').trim();
  const rawUrl = String(track.url ?? '').trim();
  if (!rawId && !rawUrl) return '';

  const allAssets = useStore.getState().allAssets;
  const matched = allAssets.find(
    (asset) =>
      asset.id === rawId ||
      asset.uri === rawId ||
      (rawUrl && asset.uri === rawUrl)
  );
  return matched?.id || rawId || rawUrl;
}

function findKnownArtwork(track: Track, key: string): string | undefined {
  const store = useStore.getState();
  const rawId = String(track.id ?? '').trim();
  const rawUrl = String(track.url ?? '').trim();

  return (
    store.metadataMap[key]?.artwork ||
    store.artworkMap[key] ||
    (rawId ? store.metadataMap[rawId]?.artwork || store.artworkMap[rawId] : undefined) ||
    (rawUrl ? store.metadataMap[rawUrl]?.artwork || store.artworkMap[rawUrl] : undefined) ||
    (typeof track.artwork === 'string' ? track.artwork : undefined)
  );
}

/**
 * Etkin parçanın bildirim/kilit ekranı üst verisini tazeler.
 *
 * NEDEN: kuyruk, dosya taraması sırasında (etiketler henüz yüklenmemişken)
 * "Unknown Artist" ile kuruluyor. Arayüz `metadataMap`/başlıktan sanatçı
 * çıkarımıyla doğru ismi gösterirken Android bildirimi ve widget ham kuyruk
 * kaydını kullandığı için "unknown artist" yazıyordu. Burada görünen meta
 * çözümlenip native parçaya yazılır; kapak biliniyorsa o da eklenir.
 *
 * Kapak henüz çözülmemişse mevcut kapak korunur (null ile silinmez).
 */
async function applyTrackMetadata(
  track: Track,
  key: string,
  artwork: string | null,
  indexHint?: number | null
): Promise<void> {
  let index = typeof indexHint === 'number' && indexHint >= 0 ? indexHint : null;
  if (index === null) {
    const activeIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
    index = typeof activeIndex === 'number' && activeIndex >= 0 ? activeIndex : null;
  }
  if (typeof index !== 'number' || index < 0) return;

  const active = await TrackPlayer.getActiveTrack().catch(() => null);
  const activeTrack = active || track;
  const activeKey = resolveTrackKey(activeTrack);
  if (activeKey && activeKey !== key) return;

  const display = resolveDisplayMetadata(activeTrack);
  const nextArtwork = artwork ?? (typeof activeTrack.artwork === 'string' ? activeTrack.artwork : null);

  const titleChanged = display.title && display.title !== activeTrack.title;
  const artistChanged = display.artist && display.artist !== activeTrack.artist;
  const artworkChanged = !!nextArtwork && nextArtwork !== activeTrack.artwork;
  if (!titleChanged && !artistChanged && !artworkChanged) return;

  await TrackPlayer.updateMetadataForTrack(index, {
    title: display.title || activeTrack.title,
    artist: display.artist || activeTrack.artist,
    album: activeTrack.album,
    duration: activeTrack.duration,
    ...(nextArtwork ? { artwork: nextArtwork } : null),
  }).catch(() => {});
}

export async function ensureActiveTrackArtwork(
  fallbackTrack?: Track | null,
  indexHint?: number | null
): Promise<string | null> {
  if (useRemoteConnectStore.getState().mode === 'client') return null;
  if (useRemoteConnectStore.getState().isRemoteConnected()) return null;

  const active = await TrackPlayer.getActiveTrack().catch(() => null);
  if (!active && indexHint == null) return null;
  const track = active || fallbackTrack || null;
  if (!track) return null;

  const rawId = String(track.id ?? '');
  if (rawId.startsWith('remote_')) return null;

  const key = resolveTrackKey(track);
  if (!key) return null;

  const knownArtwork = findKnownArtwork(track, key);
  /*
   * Bilinen yol `cacheDir/artworks` altında olabilir ve Android önbelleği
   * temizlemiş olabilir. Bayat yolu native bildirime yazmak kapağın hiç
   * görünmemesine yol açıyordu; bu yüzden yolu kullanmadan önce varlığını
   * ölçüyoruz. Dosya yoksa aşağıdaki çıkarma yoluna düşülür ve kapak aynı
   * (deterministik) yolda yeniden oluşturulur.
   */
  if (knownArtwork && (await localFileExists(knownArtwork))) {
    await applyTrackMetadata(track, key, knownArtwork, indexHint);
    return knownArtwork;
  }

  const url = String(track.url ?? '').trim();
  if (!url) {
    // Kapak yok ama isim yine de düzeltilmeli (bildirim/widget "unknown artist"
    // göstermesin). Sonsuz döngü olmaması için yalnızca bir kez denenir:
    // `applyTrackMetadata` değişiklik yoksa native çağrı yapmaz.
    await applyTrackMetadata(track, key, null, indexHint);
    return null;
  }

  if (inFlightKey === key && inFlightPromise) {
    return inFlightPromise;
  }

  inFlightKey = key;
  inFlightPromise = (async () => {
    try {
      const resolved = await getArtworkAsync(url, key);
      if (!resolved) return null;

      useStore.getState().setArtwork(key, resolved);
      await applyTrackMetadata(track, key, resolved, indexHint);
      return resolved;
    } catch {
      return null;
    } finally {
      if (inFlightKey === key) {
        inFlightKey = null;
        inFlightPromise = null;
      }
    }
  })();

  return inFlightPromise;
}
