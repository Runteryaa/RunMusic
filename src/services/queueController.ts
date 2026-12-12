import TrackPlayer, { State, Track, RepeatMode } from 'react-native-track-player';
import { useStore } from '../store/useStore';
import { useThemeStore } from '../store/useThemeStore';
import { useOptimisticPlayerStore } from '../store/useOptimisticPlayerStore';
import { saveQueueSnapshot } from './playbackStorage';
import { toPlayableTrack, toPlayableTracks } from './playbackUri';
import { getPlayCountsMap } from './statsDatabase';
import { recordEvent } from './memoryDiagnostics';
import { requestPlayerRepair } from './playerRepairBridge';
import {
  buildPlayOrder,
  buildQueueRows,
  computeUpcomingOrder,
  deriveQueueSections,
  findNextPlayableIndex,
  getPlaybackMode,
  nextPlaybackMode,
  reorderQueueOnTrackSelect,
  shuffleArray,
  smartShuffleArray,
  trackKey,
  playbackModeTargets,
  type PlaybackMode,
  type QueueSections,
} from './queueMath';

// Saf kuyruk matematiği ayrı modülde yaşar (native'siz, test edilebilir);
// buradan yeniden dışa aktarılır ki çağıranlar tek yerden import etsin.
export {
  buildPlayOrder,
  buildQueueRows,
  computeUpcomingOrder,
  deriveQueueSections,
  findNextPlayableIndex,
  getPlaybackMode,
  nextPlaybackMode,
  reorderQueueOnTrackSelect,
  shuffleArray,
  smartShuffleArray,
  trackKey,
};
export type {
  PlaybackMode,
  QueueEntry,
  QueueRow,
  QueueSections,
  QueueTrackLike,
  QueueSectionLabels,
  ReorderQueueResult,
} from './queueMath';

/**
 * Kuyruk yönetimi — Apple Music / Spotify semantiği.
 *
 * MODEL
 * -----
 * TrackPlayer kuyruğu, çalma sırasının TEK doğruluk kaynağıdır; böylece
 * bildirim, Bluetooth ve donanım tuşları (native next/prev) doğru çalışır.
 *
 * Kuyruk üç bölümden oluşur:
 *   1. Geçmiş + şu an çalan   (indeksler 0..activeIndex)
 *   2. "Sırada" (manuel)      (kullanıcının özellikle öne aldığı parçalar)
 *   3. Bağlam (kütüphane)     (kalan parçalar, kütüphane sırasında)
 *
 * `useStore.upNextIds` yalnızca 2. bölümün kimliklerini, çalınma sırasına göre
 * tutar. Bölümler kuyruktan HER ZAMAN yeniden türetilir; ayrı bir senkron
 * aboneliği gerekmez ve geri/ileri atlamalar kendiliğinden tutarlı kalır.
 *
 * Shuffle artık tek seferlik rastgele bir "sonraki" seçimi DEĞİL, bağlamın
 * kalıcı bir permütasyonudur: sıra bir kez karıştırılır, next/prev bu sırayı
 * izler ve shuffle kapatıldığında `contextIds` ile orijinal sıraya dönülür.
 */

export interface QueueTrack {
  id: string;
  url: string;
  title?: string;
  artist?: string;
  artwork?: string;
  duration?: number;
}

let isNavigatingHistory = false;
let isMutatingQueue = false;

/**
 * Çalma isteği sırası.
 *
 * Kullanıcı hızlıca iki farklı şarkıya dokunursa önceki isteğin asenkron
 * adımları (kuyruk kurma, iyimser başlık yazımı, `play`) sonradan tamamlanıp
 * ekranda/kuyrukta yanlış şarkıyı gösterebiliyordu. Her istek bir numara alır;
 * yalnızca en son numara geçerlidir ve eskiler ilk kontrol noktasında durur.
 */
let playRequestSeq = 0;
let activePlayRequestId = 0;

/**
 * Kullanıcının en son seçtiği (henüz native olarak aktifleşmemiş) parça.
 *
 * `PlaybackActiveTrackChanged` olayı gecikirse eski parçanın meta verisi
 * iyimser katmana yazılıp ekranda yanlış başlık/kapak gösterebiliyordu. Bu
 * alan, olayın gerçekten son seçime ait olup olmadığını anlamak için kullanılır.
 */
let pendingSelectionId: string | null = null;
let pendingSelectionAt = 0;
const PENDING_SELECTION_TTL_MS = 5000;

/** Yeni bir çalma isteği başlatır ve numarasını döner. */
export function beginPlayRequest(trackId?: string): number {
  activePlayRequestId = ++playRequestSeq;
  if (trackId) {
    pendingSelectionId = trackId;
    pendingSelectionAt = Date.now();
  }
  return activePlayRequestId;
}

/** Verilen istek hâlâ en güncel çalma isteği mi? */
export function isPlayRequestCurrent(requestId: number): boolean {
  return requestId === activePlayRequestId;
}

/**
 * Bir native parça değişimi olayının, kullanıcının son seçimine ait olup
 * olmadığını söyler.
 *
 * Bekleyen bir seçim varsa yalnızca o parçanın olayı kabul edilir; gecikmiş eski
 * parça olayları (ör. hızlı çift dokunuşta önceki şarkının olayı) yok sayılır.
 * Eşleşme olursa bekleyen seçim temizlenir.
 */
export function acceptTrackEvent(candidateIds: (string | null | undefined)[]): boolean {
  if (!pendingSelectionId) return true;
  if (Date.now() - pendingSelectionAt > PENDING_SELECTION_TTL_MS) {
    pendingSelectionId = null;
    return true;
  }
  const matches = candidateIds.some((id) => !!id && id === pendingSelectionId);
  if (matches) {
    pendingSelectionId = null;
  }
  return matches;
}

export function getIsNavigatingHistory(): boolean {
  return isNavigatingHistory;
}

export function setIsNavigatingHistory(val: boolean): void {
  isNavigatingHistory = val;
}

export function getIsMutatingQueue(): boolean {
  return isMutatingQueue;
}

export function setIsMutatingQueue(val: boolean): void {
  isMutatingQueue = val;
}

/**
 * Dinlenen bir parçayı geçerli oturumun kuyruk geçmişine (`playedHistory`) ekler.
 * Yalnızca o oturumda dinlenen parçaları tutar, mükerrer peş peşe eklemeleri önler
 * ve son 20 parça ile sınırlıdır (sonsuza dek uzamaz).
 */
export function recordTrackToHistory(track: Track | QueueTrack | null | undefined): void {
  if (!track) return;
  const key = trackKey(track);
  if (!key) return;

  const current = useStore.getState().playedHistory;
  if (current.length > 0 && trackKey(current[current.length - 1]) === key) {
    return;
  }

  const item = {
    id: String(track.id ?? track.url ?? ''),
    url: String(track.url ?? ''),
    title: track.title,
    artist: track.artist,
    artwork: typeof track.artwork === 'string' ? track.artwork : undefined,
  };

  useStore.getState().addToPlayedHistory(item);
}

/**
 * Gerçek dinleme geçmişine göre önceki parçaya döner ("Previous" butonu).
 * - Eğer parça 3 saniyeden fazla çalmışsa başa sarar (Spotify standardı).
 * - Dinleme geçmişinde parça varsa en son dinlenene geri döner.
 * - Geçmiş boşsa önceki kuyruk parçasına gider; o da yoksa başa sarar.
 *
 * `restartCurrent: false` → konumdan bağımsız olarak **her zaman** önceki
 * parçaya geçer. Mini oynatıcıdaki geri kaydırma bunu kullanır: kullanıcı
 * kaydırarak "önceki parça" istediğinde parçanın 3 saniyeden fazla çalmış
 * olması onu başa sarmamalı.
 */
export async function skipToPreviousTrack(
  options: { restartCurrent?: boolean } = {}
): Promise<void> {
  const restartCurrent = options.restartCurrent !== false;
  try {
    if (restartCurrent) {
      const { position } = await TrackPlayer.getProgress();
      if (position > 3) {
        await TrackPlayer.seekTo(0);
        return;
      }
    }

    const playedHistory = useStore.getState().playedHistory;
    if (playedHistory.length === 0) {
      // Geçmiş yok: kuyruk sırasına göre bir önceki parçaya geç. (Eskiden
      // burada her zaman başa sarılıyordu; mini oynatıcıda "geri" hiçbir
      // zaman önceki parçaya gitmiyordu.)
      const queue = await TrackPlayer.getQueue();
      const rawIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
      const activeIndex = typeof rawIndex === 'number' && rawIndex >= 0 ? rawIndex : 0;
      const repeatMode = useStore.getState().repeatMode;
      let prevIndex = activeIndex - 1;
      if (prevIndex < 0 && repeatMode === RepeatMode.Queue && queue.length > 0) {
        prevIndex = queue.length - 1;
      }
      if (prevIndex >= 0 && prevIndex < queue.length) {
        await TrackPlayer.skip(prevIndex);
        await TrackPlayer.play();
        await persistQueue();
        return;
      }
      if (restartCurrent) {
        await TrackPlayer.seekTo(0);
      }
      return;
    }

    const targetTrack = playedHistory[playedHistory.length - 1];
    const newHistory = playedHistory.slice(0, -1);

    isNavigatingHistory = true;
    useStore.getState().setPlayedHistory(newHistory);

    const queue = await TrackPlayer.getQueue();
    const targetKey = trackKey(targetTrack);
    const targetIndex = queue.findIndex((t) => trackKey(t) === targetKey);

    if (targetIndex >= 0) {
      await TrackPlayer.skip(targetIndex);
    } else {
      const rawActive = await TrackPlayer.getActiveTrackIndex();
      const active = typeof rawActive === 'number' && rawActive >= 0 ? rawActive : 0;
      await TrackPlayer.add(toPlayableTrack(targetTrack as Track), active);
      await TrackPlayer.skip(active);
    }
    await TrackPlayer.play();
    await persistQueue();
  } catch (e) {
    console.warn('[queueController] skipToPreviousTrack error:', e);
    try {
      await TrackPlayer.skipToPrevious();
      await TrackPlayer.play();
    } catch {
      // ignore
    }
  } finally {
    setTimeout(() => {
      isNavigatingHistory = false;
    }, 600);
  }
}

/**
 * Kuyruk ekranındaki "ÖNCEDEN ÇALINAN" bölümünden bir parçaya dokunulduğunda çalışır.
 * Tıklanan parçaya döner ve geçmişi o noktaya kadar geri sarar.
 */
export async function playHistoryTrack(historyIndex: number, track?: Track | QueueTrack): Promise<void> {
  try {
    const currentHistory = useStore.getState().playedHistory;
    const targetTrack = track || currentHistory[historyIndex];
    if (!targetTrack) return;

    const newHistory = currentHistory.slice(0, historyIndex);

    isNavigatingHistory = true;
    useStore.getState().setPlayedHistory(newHistory);

    const queue = await TrackPlayer.getQueue();
    const targetKey = trackKey(targetTrack);
    const targetIndex = queue.findIndex((t) => trackKey(t) === targetKey);

    const allAssets = useStore.getState().allAssets;
    const canonicalId = resolveTrackId(targetTrack, allAssets);
    const meta =
      (canonicalId && useStore.getState().metadataMap[canonicalId]) ||
      useStore.getState().metadataMap[targetTrack.id];
    const art =
      meta?.artwork ||
      (canonicalId && useStore.getState().artworkMap[canonicalId]) ||
      useStore.getState().artworkMap[targetTrack.id] ||
      (typeof targetTrack.artwork === 'string' ? targetTrack.artwork : null);
    const summary = {
      id: canonicalId || targetTrack.id,
      title: meta?.title || targetTrack.title || 'Unknown Title',
      artist: meta?.artist || targetTrack.artist || 'Unknown Artist',
      duration: (targetTrack as any).duration || 0,
      hasArtwork: !!art,
    };
    useOptimisticPlayerStore.getState().setOptimisticTrack(summary, art);
    if (art && useStore.getState().preferences.dynamicColorFromArtwork) {
      useThemeStore.getState().updateThemeFromArtwork(art);
    }

    if (targetIndex >= 0) {
      await TrackPlayer.skip(targetIndex);
    } else {
      const rawActive = await TrackPlayer.getActiveTrackIndex();
      const active = typeof rawActive === 'number' && rawActive >= 0 ? rawActive : 0;
      await TrackPlayer.add(toPlayableTrack(targetTrack as Track), active);
      await TrackPlayer.skip(active);
    }
    await TrackPlayer.play();
    await persistQueue();
  } catch (e) {
    console.warn('[queueController] playHistoryTrack error:', e);
  } finally {
    setTimeout(() => {
      isNavigatingHistory = false;
    }, 600);
  }
}

/** Kuyruk modelini diske yazar (yapısal değişikliklerden sonra çağrılır). */
async function persistQueue(): Promise<void> {
  const s = useStore.getState();
  await saveQueueSnapshot({
    upNextIds: s.upNextIds,
    contextIds: s.contextIds,
    isShuffle: s.isShuffle,
    manualOnlyQueue: !isAutoAddToQueueEnabled(),
  });
  s.bumpQueueRevision();
}

async function readQueueState(): Promise<{ queue: Track[]; activeIndex: number; activeTrack: Track | null }> {
  const queue = await TrackPlayer.getQueue().catch(() => []);
  const activeTrack = await TrackPlayer.getActiveTrack().catch(() => null);
  let activeIndex = -1;
  if (activeTrack) {
    const aKey = trackKey(activeTrack);
    activeIndex = queue.findIndex((t) => trackKey(t) === aKey);
  }
  if (activeIndex < 0) {
    const rawIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
    activeIndex = typeof rawIndex === 'number' && rawIndex >= 0 && rawIndex < queue.length ? rawIndex : 0;
  }
  return { queue, activeIndex, activeTrack: activeTrack ?? null };
}

export async function getQueueSections(): Promise<QueueSections<Track>> {
  const { queue, activeIndex, activeTrack } = await readQueueState();
  const upNextIds = useStore.getState().upNextIds;
  const playedHistory = useStore.getState().playedHistory;
  const activeKey = activeTrack ? trackKey(activeTrack) : undefined;

  // Kuyrukta henüz yer almayan optimistik upNext parçalarını store üzerinden tamamla
  const queueKeys = new Set(queue.map(trackKey));
  const missingTracks: Track[] = [];

  if (upNextIds.length > 0) {
    const allAssets = useStore.getState().allAssets;
    const metadataMap = useStore.getState().metadataMap;
    const artworkMap = useStore.getState().artworkMap;

    for (const id of upNextIds) {
      if (!queueKeys.has(id)) {
        const asset = allAssets.find((a) => a.id === id || a.uri === id);
        if (asset) {
          const meta = metadataMap[asset.id];
          const t: Track = {
            id: asset.id,
            url: asset.uri,
            title: meta?.title || asset.filename,
            artist: meta?.artist || "Unknown Artist",
            artwork: meta?.artwork || artworkMap[asset.id] || undefined,
            duration: asset.duration,
          } as Track;
          missingTracks.push(t);
          queueKeys.add(id);
        }
      }
    }
  }

  const effectiveQueue = missingTracks.length > 0 ? [...queue, ...missingTracks] : queue;

  return deriveQueueSections(
    effectiveQueue,
    activeIndex,
    upNextIds,
    playedHistory as any,
    activeKey
  );
}

/**
 * Kullanıcı kuyruk listesinden (veya kütüphanede zaten kuyrukta olan) bir parçaya
 * dokunduğunda o parçayı çalar.
 *
 * Eğer "Öncelikli Sıra"da bekleyen parçalar varken "Önceliksiz Sıra"dan bir parçaya
 * basıldıysa, öncelikli parçalar yeni parçanın hemen ardına taşınır (kaybolmaz).
 */
export async function playQueueTrack(
  queueIndex: number,
  trackId?: string,
  requestId?: number
): Promise<void> {
  const playRequest = requestId ?? beginPlayRequest(trackId);
  const queue = await TrackPlayer.getQueue().catch(() => []);
  if (queue.length === 0) return;
  // Bu istekten sonra başka bir şarkı seçildiyse eski isteği iptal et.
  if (!isPlayRequestCurrent(playRequest)) return;

  let targetIndex = -1;
  if (trackId) {
    targetIndex = queue.findIndex(
      (t) => trackKey(t) === trackId || t.id === trackId || t.url === trackId
    );
  }
  if (targetIndex < 0 && queueIndex >= 0 && queueIndex < queue.length) {
    targetIndex = queueIndex;
  }
  if (targetIndex < 0 || targetIndex >= queue.length) return;

  const targetTrack = queue[targetIndex];
  if (!targetTrack) return;

  // Optimistik arayüz ve dinamik tema güncellemesi
  const allAssets = useStore.getState().allAssets;
  const canonicalId = resolveTrackId(targetTrack, allAssets);
  const meta =
    (canonicalId && useStore.getState().metadataMap[canonicalId]) ||
    useStore.getState().metadataMap[targetTrack.id];
  const art =
    meta?.artwork ||
    (canonicalId && useStore.getState().artworkMap[canonicalId]) ||
    useStore.getState().artworkMap[targetTrack.id] ||
    (typeof targetTrack.artwork === 'string' ? targetTrack.artwork : null);

  const summary = {
    id: canonicalId || targetTrack.id,
    title: meta?.title || targetTrack.title || 'Unknown Title',
    artist: meta?.artist || targetTrack.artist || 'Unknown Artist',
    duration: targetTrack.duration || 0,
    hasArtwork: !!art,
  };

  // Doğrudan hedef parçaya atla ve çal (ses kesintisi ve setQueue sıfırlaması olmadan).
  // Optimistik arayüz/tema, atlama ile AYNI anda uygulanır: önce uygulanırsa
  // "arayüz değişti ama şarkı başlamadı", sonra uygulanırsa "şarkı başladı ama
  // arayüz eskide kaldı" görüntüsü oluşuyordu.
  try {
    await TrackPlayer.skip(targetIndex);
    useOptimisticPlayerStore.getState().setOptimisticTrack(summary, art);
    if (art && useStore.getState().preferences.dynamicColorFromArtwork) {
      useThemeStore.getState().updateThemeFromArtwork(art);
    }
    await TrackPlayer.play();
  } catch (skipError) {
    // Atlama başarısızsa arayüz de değişmemeli; hatayı çağırana bırak.
    throw skipError;
  }

  const currentUpNextIds = useStore.getState().upNextIds;
  const clearOnSelect = useStore.getState().preferences.clearQueueOnTrackSelect;
  const targetKey = trackKey(targetTrack);

  let newUpNext = currentUpNextIds.filter((id) => id !== targetKey);
  if (clearOnSelect) {
    newUpNext = [];
  }

  if (newUpNext.length > 0) {
    await syncUpcomingQueue(newUpNext);
  } else {
    useStore.getState().setUpNextIds([]);
    await persistQueue();
    useStore.getState().bumpQueueRevision();
  }
}

/** Kullanıcı kütüphaneden bir parçaya dokunduğunda kuyruğu kurar ve çalar. */
export const CONTEXT_BUFFER_TARGET_DEFAULT = 20;
export const CONTEXT_REPLENISH_THRESHOLD_DEFAULT = 10;

export function getContextBufferTarget(): number {
  const pref = useStore.getState().preferences?.queueBufferTarget;
  return typeof pref === 'number' && pref >= 5 ? pref : CONTEXT_BUFFER_TARGET_DEFAULT;
}

export function getContextReplenishThreshold(): number {
  const pref = useStore.getState().preferences?.queueReplenishThreshold;
  return typeof pref === 'number' && pref >= 1 ? pref : CONTEXT_REPLENISH_THRESHOLD_DEFAULT;
}

let activeContextOrder: string[] = [];

/**
 * "Temizle" sonrası ilk senkronda, çalan parçadan önceki eski kitaplık
 * geçmişini de kuyruktan düşür. Aksi halde Tümünü Tekrarla, temizlenen eski
 * parçaları da döngüye sokar.
 */
let trimHistoryOnNextSync = false;

/**
 * Kuyruk tamamen temizlendiğinde, bir sonraki senkronda çalan parçanın
 * ardındaki eski kütüphane parçalarının yeniden eklenmesini engeller.
 */
let dropContextOnNextSync = false;

/**
 * Kuyruğa otomatik şarkı ekleme açık mı?
 *
 * Tek doğruluk kaynağı kalıcı tercih `preferences.autoAddToQueue`. Kapalıyken
 * kuyruk kütüphaneden yenilenmez; yalnızca seçilen bağlamın ilk penceresi ve
 * kullanıcının elle eklediği parçalar çalar.
 */
function isAutoAddToQueueEnabled(): boolean {
  return useStore.getState().preferences?.autoAddToQueue !== false;
}

/**
 * Eski "yalnızca manuel kuyruk" API'si. `true` otomatik eklemeyi kapatır,
 * `false` normal kütüphane davranışına döner.
 */
export function setManualOnlyQueueMode(value: boolean): void {
  const store = useStore.getState();
  if (store.preferences.autoAddToQueue === !value) return;
  store.updatePreferences({ autoAddToQueue: !value });
}

export function getActiveContextOrder(): string[] {
  if (activeContextOrder.length === 0) {
    activeContextOrder = useStore.getState().contextIds || [];
  }
  return activeContextOrder;
}

export function setActiveContextOrder(order: string[]): void {
  activeContextOrder = order;
}

/**
 * Uygulama yeniden açıldığında veya kuyruk dışarıdan değiştiğinde akıllı/klasik
 * karışık sırasını yeniden kurar. Böylece `contextIds` (orijinal kütüphane
 * sırası) kuyruk yenilemesi sırasında akıllı sıranın yerini almaz.
 */
export async function rebuildActiveContextOrderFromCurrentQueue(): Promise<void> {
  try {
    // Otomatik ekleme kapalıysa karışık sıra yeniden kurulmaz; mevcut sıra korunur.
    if (!isAutoAddToQueueEnabled()) {
      setActiveContextOrder(useStore.getState().contextIds || []);
      return;
    }

    const { queue, activeIndex } = await readQueueState();
    if (queue.length === 0) return;

    const store = useStore.getState();
    const queueKeys = queue.map((track) => trackKey(track)).filter(Boolean);
    const originalIds = store.contextIds.length > 0 ? store.contextIds : queueKeys;

    if (!store.isShuffle) {
      setActiveContextOrder(originalIds);
      return;
    }

    const queueKeySet = new Set(queueKeys);
    const remainingIds = originalIds.filter((id) => id && !queueKeySet.has(id));
    const metadataMap = store.metadataMap;

    if (store.isSmartShuffle) {
      let playCounts: Record<string, number> | undefined;
      try {
        playCounts = await getPlayCountsMap();
      } catch {
        // ignore
      }

      const seedArtists = queue
        .slice(Math.max(0, activeIndex - 1), activeIndex + 1)
        .map((track) => metadataMap[trackKey(track)]?.artist || track.artist)
        .filter((artist): artist is string => Boolean(artist));

      const remaining = smartShuffleArray(
        remainingIds.map((id) => ({ id, artist: metadataMap[id]?.artist })),
        {
          playCounts,
          getArtist: (track) => track.artist,
          seedArtists,
        }
      ).map((track) => track.id);

      setActiveContextOrder([...queueKeys, ...remaining]);
      return;
    }

    setActiveContextOrder([...queueKeys, ...shuffleArray(remainingIds)]);
  } catch (e) {
    console.warn('[queueController] rebuildActiveContextOrder error:', e);
  }
}

export function getUpcomingContextWindow(
  orderIds: string[],
  startId: string,
  limit: number = getContextBufferTarget(),
  isRepeatQueue: boolean = false
): string[] {
  const startIdx = orderIds.indexOf(startId);
  const effectiveStart = startIdx >= 0 ? startIdx : 0;
  const upcoming: string[] = [];

  for (let i = 1; i <= limit; i++) {
    const nextIdx = effectiveStart + i;
    if (nextIdx < orderIds.length) {
      upcoming.push(orderIds[nextIdx]);
    } else if (isRepeatQueue && orderIds.length > 0) {
      upcoming.push(orderIds[nextIdx % orderIds.length]);
    } else {
      break;
    }
  }
  return upcoming;
}

let isReplenishing = false;

/** Son 10 parça kaldığında kütüphaneden 10 parça daha ekleyerek kuyruğu 20 parçaya tamamlar. */
export async function replenishUpcomingQueueIfNeeded(): Promise<void> {
  // Otomatik ekleme kapalıyken kuyruk kütüphaneden asla yeniden doldurulmaz.
  if (!isAutoAddToQueueEnabled() || isReplenishing) return;
  isReplenishing = true;
  try {
    const { queue, activeIndex } = await readQueueState();
    if (queue.length === 0 || activeIndex < 0) return;

    const upNextSet = new Set(useStore.getState().upNextIds);
    const upcomingContext = queue.slice(activeIndex + 1).filter((t) => {
      const k = trackKey(t);
      return k && !upNextSet.has(k);
    });

    const threshold = getContextReplenishThreshold();
    if (upcomingContext.length >= threshold) {
      return;
    }

    const fullOrder = getActiveContextOrder();
    if (fullOrder.length === 0) return;

    let lastContextKey = "";
    for (let i = queue.length - 1; i >= 0; i--) {
      const k = trackKey(queue[i]);
      if (k && !upNextSet.has(k) && fullOrder.includes(k)) {
        lastContextKey = k;
        break;
      }
    }

    let nextIdx = 0;
    if (lastContextKey) {
      const found = fullOrder.lastIndexOf(lastContextKey);
      if (found >= 0) nextIdx = found + 1;
    } else {
      const activeKey = trackKey(queue[activeIndex]);
      const found = activeKey ? fullOrder.indexOf(activeKey) : -1;
      nextIdx = found >= 0 ? found + 1 : 0;
    }

    const needed = Math.max(1, getContextBufferTarget() - upcomingContext.length);
    const repeatMode = useStore.getState().repeatMode;
    const isRepeatQueue = repeatMode === RepeatMode.Queue;

    const idsToAdd: string[] = [];
    for (let i = 0; i < needed; i++) {
      const targetIdx = nextIdx + i;
      if (targetIdx < fullOrder.length) {
        idsToAdd.push(fullOrder[targetIdx]);
      } else if (isRepeatQueue && fullOrder.length > 0) {
        idsToAdd.push(fullOrder[targetIdx % fullOrder.length]);
      } else {
        break;
      }
    }

    if (idsToAdd.length === 0) return;

    const allAssets = useStore.getState().allAssets;
    const metadataMap = useStore.getState().metadataMap;

    const tracksToAdd: Track[] = [];
    for (const id of idsToAdd) {
      const asset = allAssets.find((a) => a.id === id || a.uri === id);
      if (asset) {
        const meta = metadataMap[asset.id];
        tracksToAdd.push({
          id: asset.id,
          url: asset.uri,
          title: meta?.title || asset.filename,
          artist: meta?.artist || "Unknown Artist",
          // Upcoming tracks never carry artwork. The notification resolves the
          // cover only when one of them becomes the active track.
          artwork: undefined,
          duration: asset.duration,
        } as Track);
      }
    }

    if (tracksToAdd.length > 0) {
      await TrackPlayer.add(toPlayableTracks(tracksToAdd));
      useStore.getState().bumpQueueRevision();
    }
  } catch (err) {
    console.warn("[queueController] replenishUpcomingQueueIfNeeded error:", err);
  } finally {
    isReplenishing = false;
  }
}

export async function startPlaybackFromLibrary(params: {
  tracks: QueueTrack[];
  startId: string;
  shuffle: boolean;
  smartShuffle?: boolean;
  /** Çağıran tarafın başlattığı çalma isteği numarası (hızlı seçim yarışını önler). */
  requestId?: number;
}): Promise<void> {
  const { tracks, startId, shuffle, smartShuffle = false } = params;
  const playRequest = params.requestId ?? beginPlayRequest(startId);
  // Kütüphaneden çalma normal (bağlamlı) kuyruğa geri döner ve otomatik
  // eklemeyi yeniden açar.
  setManualOnlyQueueMode(false);
  const contextIds = tracks.map((t) => t.id);
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const metadataMap = useStore.getState().metadataMap;

  const currentRepeatMode = useStore.getState().repeatMode;
  const targetRepeatMode = shuffle
    ? RepeatMode.Off
    : currentRepeatMode === RepeatMode.Track
      ? RepeatMode.Track
      : RepeatMode.Queue;
  if (currentRepeatMode !== targetRepeatMode) {
    useStore.getState().setRepeatMode(targetRepeatMode);
    try {
      await TrackPlayer.setRepeatMode(targetRepeatMode);
    } catch {
      // Player hazır değilse kuyruk kurulumu tamamlandıktan sonra tekrar denenir.
    }
  }

  let playCounts: Record<string, number> | undefined;
  if (shuffle && smartShuffle) {
    try {
      playCounts = await getPlayCountsMap();
    } catch {
      // ignore
    }
  }

  // Bu istek eskidiyse (kullanıcı bu arada başka bir şarkı seçtiyse) kuyruğu
  // ezme ve çalmayı başlatma.
  if (!isPlayRequestCurrent(playRequest)) return;

  const orderIds = buildPlayOrder(contextIds, startId, shuffle, {
    smartShuffle,
    playCounts,
    getArtist: (id) => metadataMap[id]?.artist || byId.get(id)?.artist,
    seedArtists: [
      metadataMap[startId]?.artist || byId.get(startId)?.artist || '',
    ].filter(Boolean),
  });
  const ordered = orderIds
    .map((id) => byId.get(id))
    .filter((t): t is QueueTrack => Boolean(t));

  const startIndex = Math.max(0, orderIds.indexOf(startId));
  const startTrack = ordered[startIndex];
  recordAttemptedTrack(startTrack, startIndex);

  // Arayüz/tema bilgisi burada YALNIZCA hesaplanır; uygulanması `play()`
  // öncesine bırakılır. Erken uygulanırsa kuyruk kurulumu (setQueue) uzun
  // sürdüğünde ekran yeni şarkıya geçip ses eski şarkıda kalıyordu — kullanıcı
  // bunu "arayüz değişti ama şarkı başlamadı" olarak görüyordu.
  let optimisticApply: (() => void) | null = null;
  if (startTrack) {
    const meta = metadataMap[startTrack.id];
    const art =
      meta?.artwork ||
      useStore.getState().artworkMap[startTrack.id] ||
      (typeof startTrack.artwork === 'string' ? startTrack.artwork : null);
    const summary = {
      id: startTrack.id,
      title: meta?.title || startTrack.title || 'Unknown Title',
      artist: meta?.artist || startTrack.artist || 'Unknown Artist',
      duration: startTrack.duration || 0,
      hasArtwork: !!art,
    };
    optimisticApply = () => {
      useOptimisticPlayerStore.getState().setOptimisticTrack(summary, art);
      if (art && useStore.getState().preferences.dynamicColorFromArtwork) {
        useThemeStore.getState().updateThemeFromArtwork(art);
      }
    };
  }

  // Kullanıcının manuel olarak eklediği (Up Next) şarkıları koru
  const clearOnSelect = useStore.getState().preferences.clearQueueOnTrackSelect;
  const currentUpNextIds = useStore.getState().upNextIds;
  let preservedUpNextTracks: Track[] = [];

  if (!clearOnSelect && currentUpNextIds.length > 0) {
    try {
      const oldQueue = await TrackPlayer.getQueue().catch(() => []);
      const upNextSet = new Set(currentUpNextIds);
      const trackMap = new Map<string, Track>();
      for (const t of oldQueue) {
        const k = trackKey(t);
        if (k && upNextSet.has(k) && !trackMap.has(k)) {
          trackMap.set(k, t);
        }
      }
      for (const [id, t] of byId.entries()) {
        if (upNextSet.has(id) && !trackMap.has(id)) {
          trackMap.set(id, t as Track);
        }
      }
      const allAssets = useStore.getState().allAssets;
      for (const asset of allAssets) {
        if (upNextSet.has(asset.id) && !trackMap.has(asset.id)) {
          const meta = metadataMap[asset.id];
          trackMap.set(asset.id, {
            id: asset.id,
            url: asset.uri,
            title: meta?.title || asset.filename,
            artist: meta?.artist || 'Unknown Artist',
            artwork: meta?.artwork || useStore.getState().artworkMap[asset.id] || undefined,
            duration: asset.duration,
          } as Track);
        }
      }
      preservedUpNextTracks = currentUpNextIds
        .map((id) => trackMap.get(id))
        .filter((t): t is Track => Boolean(t) && trackKey(t) !== startId);
    } catch (e) {
      console.warn('[queueController] Failed to preserve existing upNext queue:', e);
    }
  }

  setActiveContextOrder(orderIds);

  const isRepeatQueue = useStore.getState().repeatMode === RepeatMode.Queue;
  const upcomingContextIds = getUpcomingContextWindow(
    orderIds,
    startId,
    getContextBufferTarget(),
    isRepeatQueue
  );
  const upNextKeys = new Set(preservedUpNextTracks.map((t) => trackKey(t)));

  const allAssets = useStore.getState().allAssets;
  const upcomingContextTracks = upcomingContextIds
    .filter((id) => !upNextKeys.has(id))
    .map((id) => {
      const direct = byId.get(id);
      if (direct) return direct as Track;
      const asset = allAssets.find((a) => a.id === id || a.uri === id);
      if (asset) {
        const meta = metadataMap[asset.id];
        return {
          id: asset.id,
          url: asset.uri,
          title: meta?.title || asset.filename,
          artist: meta?.artist || "Unknown Artist",
          artwork: meta?.artwork || useStore.getState().artworkMap[asset.id] || undefined,
          duration: asset.duration,
        } as Track;
      }
      return null;
    })
    .filter((t): t is Track => Boolean(t));

  const finalQueue: Track[] = [
    startTrack as Track,
    ...preservedUpNextTracks,
    ...upcomingContextTracks,
  ];
  const finalStartIndex = 0;

  const enrichedQueue = finalQueue.map((t, index) => {
    const k = trackKey(t);
    const meta = metadataMap[k];
    // Only the track that is actually playing gets artwork in the native
    // queue. Keeping artwork on every queued item makes the media session load
    // and retain covers for the whole queue.
    const art =
      index === finalStartIndex
        ? meta?.artwork ||
          useStore.getState().artworkMap[k] ||
          (typeof t.artwork === 'string' ? t.artwork : undefined)
        : undefined;
    return {
      ...t,
      title: meta?.title || t.title,
      artist: meta?.artist || t.artist,
      artwork: art,
    };
  });

  // setQueue öncesi son kontrol: bu arada yeni bir şarkı seçildiyse mevcut
  // kuyruğu ezme (asıl yarış tam burada oluşuyordu).
  if (!isPlayRequestCurrent(playRequest)) return;

  await TrackPlayer.setQueue(toPlayableTracks(enrichedQueue));
  if (finalStartIndex > 0) {
    await TrackPlayer.skip(finalStartIndex);
  }
  // Kuyruk hazır ve ses gerçekten başlamak üzereyken arayüz/tema uygulanır.
  // Böylece "ekran yeni şarkıya geçti ama ses hâlâ eskisinde" durumu oluşmaz.
  try {
    optimisticApply?.();
    await TrackPlayer.play();
  } catch (e) {
    console.warn('[queueController] startPlaybackFromLibrary play error:', e);
    await handlePlaybackError(e, startTrack, finalStartIndex);
  }

  // Bu istek eskidiyse store'u (contextIds / isShuffle) de yazma.
  if (!isPlayRequestCurrent(playRequest)) return;

  // TEK `set`: zustand persist her set çağrısında TÜM store'u serileştirip
  // diske yazdığı için iki ayrı action çağırmak gereksiz iki yazım demekti.
  useStore.setState({
    contextIds,
    upNextIds: preservedUpNextTracks.map((t) => trackKey(t)),
    playedHistory: [],
    isShuffle: shuffle,
    isSmartShuffle: shuffle ? smartShuffle : false,
  });
  await persistQueue();
}


let persistTimeout: ReturnType<typeof setTimeout> | null = null;
/** Diske yazmayı debounce eder; peş peşe yapılan ekleme ve taşımaların arayüzü dondurmasını önler. */
export function schedulePersistQueue(): void {
  if (persistTimeout) clearTimeout(persistTimeout);
  persistTimeout = setTimeout(() => {
    persistQueue().catch(() => {});
  }, 350);
}

let pendingSyncIds: string[] | null = null;
let pendingExtraTracks: Track[] = [];
let isSyncing = false;
let syncIdleWaiters: (() => void)[] = [];

/**
 * Devam eden native kuyruk senkronizasyonunun bitmesini bekler. "Temizle"
 * gibi yapısal işlemlerden sonra anlık görüntünün doğru yazılması için kullanılır.
 */
export function flushNativeQueueSync(): Promise<void> {
  if (!isSyncing && pendingSyncIds === null) return Promise.resolve();
  return new Promise((resolve) => {
    syncIdleWaiters.push(resolve);
  });
}

function notifySyncIdle(): void {
  const waiters = syncIdleWaiters;
  syncIdleWaiters = [];
  for (const resolve of waiters) resolve();
}

/**
 * Arka planda native TrackPlayer kuyruğunu asenkron olarak günceller.
 * UI'ı ASLA bloklamaz; peş peşe gelen çağrıları birleştirerek (coalesce)
 * gereksiz ara güncellemeleri atlar ve minimum köprü yükü oluşturur.
 */
function enqueueNativeSync(newUpNextIds: string[], extraTracks: Track[] = []): void {
  pendingSyncIds = newUpNextIds;
  if (extraTracks.length > 0) {
    pendingExtraTracks.push(...extraTracks);
  }

  if (isSyncing) return;
  isSyncing = true;

  (async () => {
    while (pendingSyncIds !== null) {
      const currentIds = pendingSyncIds;
      const currentExtras = pendingExtraTracks;
      pendingSyncIds = null;
      pendingExtraTracks = [];

      try {
        await executeNativeUpcomingSync(currentIds, currentExtras);
      } catch (e) {
        console.warn('[queueController] executeNativeUpcomingSync error:', e);
      }
    }
    isSyncing = false;
    schedulePersistQueue();
    notifySyncIdle();
  })();
}

/**
 * Yerel oynatıcıdaki yaklaşan (upcoming) parçaları çalan parçayı durdurmadan
 * kesintisiz (gapless) olarak senkronize eder.
 */
async function executeNativeUpcomingSync(
  newUpNextIds: string[],
  extraTracks: Track[] = []
): Promise<void> {
  let { queue, activeIndex } = await readQueueState();

  const dropContext = dropContextOnNextSync;
  dropContextOnNextSync = false;

  if (trimHistoryOnNextSync) {
    trimHistoryOnNextSync = false;
    if (queue.length > 0 && activeIndex > 0) {
      // Yalnızca çalan parçadan ÖNCEKİ indeksler kaldırılır; aktif parça ve
      // konumu korunur, böylece ses kesilmez.
      const historyIndexes = Array.from({ length: activeIndex }, (_, i) => i);
      try {
        // Sahte "aktif parça değişti" olaylarının geçmişe/upNext'e yazılmasını önle.
        setIsMutatingQueue(true);
        await TrackPlayer.remove(historyIndexes);
        const refreshed = await readQueueState();
        queue = refreshed.queue;
        activeIndex = refreshed.activeIndex;
      } catch (err) {
        console.warn('[queueController] Geçmiş kuyruğu temizlenemedi:', err);
      }
    }
  }

  const allAssets = useStore.getState().allAssets;
  const metadataMap = useStore.getState().metadataMap;
  const artworkMap = useStore.getState().artworkMap;

  // Havuz: Mevcut kuyruktaki tüm parçalar + dışarıdan gelen parçalar
  const pool = new Map<string, Track>();
  for (const t of queue) {
    const k = trackKey(t);
    if (k && !pool.has(k)) pool.set(k, t);
  }
  for (const t of extraTracks) {
    const k = trackKey(t);
    if (k && !pool.has(k)) pool.set(k, t);
  }

  const upNextTracks: Track[] = [];
  const validUpNextIds: string[] = [];
  for (const id of newUpNextIds) {
    let t = pool.get(id);
    if (!t) {
      const asset = allAssets.find((a) => a.id === id || a.uri === id);
      if (asset) {
        const meta = metadataMap[asset.id];
        t = {
          id: asset.id,
          url: asset.uri,
          title: meta?.title || asset.filename,
          artist: meta?.artist || 'Unknown Artist',
          artwork: meta?.artwork || artworkMap[asset.id] || undefined,
          duration: asset.duration,
        } as Track;
        pool.set(id, t);
      }
    }
    if (t) {
      upNextTracks.push(t);
      validUpNextIds.push(id);
    }
  }

  if (queue.length === 0 || activeIndex < 0) {
    setIsMutatingQueue(false);
    const initialTracks = upNextTracks.length > 0 ? upNextTracks : extraTracks;
    if (initialTracks.length > 0) {
      // First added track becomes active; only that one may keep artwork.
      const sanitized = initialTracks.map((track, index) => ({
        ...track,
        artwork: index === 0 ? track.artwork : undefined,
      }));
      await TrackPlayer.add(toPlayableTracks(sanitized));
    }
    return;
  }

  const upNextSet = new Set(validUpNextIds);
  const activeTrackKey = trackKey(queue[activeIndex]);

  // Mevcut çalan parçanın ardındaki kütüphane bağlamı parçaları
  // (Öncelikli sırada olanlar ve çalan parça elenir).
  //
  // Kuyruk tamamen temizlendiyse bu senkronda bağlam KORUNMAZ; aksi halde
  // "Temizle" ile boşaltılan kuyruk yeniden dolar ve tekrar yalnızca manuel
  // parçalar arasında dönmez.
  const remainingContext: Track[] = [];
  if (!dropContext) {
    const seenContext = new Set<string>();
    for (let i = activeIndex + 1; i < queue.length; i++) {
      const t = queue[i];
      const k = trackKey(t);
      if (k && !upNextSet.has(k) && k !== activeTrackKey && !seenContext.has(k)) {
        seenContext.add(k);
        remainingContext.push(t);
      }
    }
  }

  const upcoming = [...upNextTracks, ...remainingContext].map((track) => ({
    ...track,
    artwork: undefined,
  }));

  setIsMutatingQueue(true);
  try {
    await TrackPlayer.removeUpcomingTracks();
    if (upcoming.length > 0) {
      await TrackPlayer.add(toPlayableTracks(upcoming));
    }
  } catch (err) {
    console.warn('[queueController] executeNativeUpcomingSync error:', err);
  } finally {
    setTimeout(() => {
      setIsMutatingQueue(false);
    }, 400);
  }
}

/** Dışarıya açık kuyruk senkronizasyonu (anında optimistik güncelleme + arka plan native sync). */
export function syncUpcomingQueue(
  newUpNextIds: string[],
  extraTracks: Track[] = []
): void {
  useStore.getState().setUpNextIds(newUpNextIds);
  useStore.getState().bumpQueueRevision();
  enqueueNativeSync(newUpNextIds, extraTracks);
}

async function insertManual(track: QueueTrack, position: 'next' | 'end'): Promise<void> {
  const key = trackKey(track);
  if (!key) return;

  const currentUpNext = useStore.getState().upNextIds;
  const remaining = currentUpNext.filter((id) => id !== key);
  const newUpNextIds = position === 'next' ? [key, ...remaining] : [...remaining, key];

  // 1. ANINDA (0ms) İyimser Güncelleme: UI hiç beklemeden yenilenir!
  useStore.getState().setUpNextIds(newUpNextIds);
  useStore.getState().bumpQueueRevision();

  // 2. Arka planda native TrackPlayer ve kalıcı depolama senkronizasyonu
  enqueueNativeSync(newUpNextIds, [track as Track]);
}

/** Şarkıyı hemen mevcut parçadan sonra çalar ("Play next"). */
export function playNext(track: QueueTrack): Promise<void> {
  return insertManual(track, 'next');
}

/** Şarkıyı manuel kuyruğun sonuna ekler (bağlamdan önce çalınır). */
export function addToQueue(track: QueueTrack): Promise<void> {
  return insertManual(track, 'end');
}

/**
 * Birden fazla parçayı (ör. eklentiden gelen şarkılar) yüksek öncelikli
 * "Sırada" bölümünün sonuna veya hemen ardına ekler.
 */
export async function addTracksToQueue(
  tracks: QueueTrack[],
  position: 'next' | 'end' = 'end'
): Promise<void> {
  if (!tracks || tracks.length === 0) return;
  const newKeys = tracks.map((t) => trackKey(t)).filter(Boolean);
  const currentUpNext = useStore.getState().upNextIds;
  const remaining = currentUpNext.filter((id) => !newKeys.includes(id));
  const newUpNextIds =
    position === 'next' ? [...newKeys, ...remaining] : [...remaining, ...newKeys];

  // 1. ANINDA (0ms) İyimser Güncelleme
  useStore.getState().setUpNextIds(newUpNextIds);
  useStore.getState().bumpQueueRevision();

  // 2. Arka plan native sync
  enqueueNativeSync(newUpNextIds, tracks as Track[]);
}

/**
 * Düşük öncelikli bağlam (kütüphane) listesindeki bir parçayı
 * yüksek öncelikli "Sırada" (Up Next) bölümünün sonuna taşır.
 */
export async function promoteContextTrackToUpNext(queueIndex: number, trackId?: string): Promise<void> {
  const currentUpNext = useStore.getState().upNextIds;
  const key = trackId;

  if (key && currentUpNext.includes(key)) return;

  let targetTrack: Track | undefined;
  const queue = await TrackPlayer.getQueue().catch(() => []);
  let targetIndex = queueIndex;
  if (trackId) {
    const resolved = queue.findIndex(
      (t) => trackKey(t) === trackId || t.id === trackId || t.url === trackId
    );
    if (resolved >= 0) targetIndex = resolved;
  }
  if (targetIndex >= 0 && targetIndex < queue.length) {
    targetTrack = queue[targetIndex];
  }

  const effectiveKey = key || (targetTrack ? trackKey(targetTrack) : '');
  if (!effectiveKey || currentUpNext.includes(effectiveKey)) return;

  const newUpNextIds = [...currentUpNext, effectiveKey];

  // 1. ANINDA (0ms) İyimser Güncelleme
  useStore.getState().setUpNextIds(newUpNextIds);
  useStore.getState().bumpQueueRevision();

  // 2. Arka plan native sync
  enqueueNativeSync(newUpNextIds, targetTrack ? [targetTrack] : []);
}

/**
 * Sıradaki bir öğeyi kuyruktan çıkarır ve `upNextIds`'i yeniden eşitler.
 * Yalnızca mevcut parçanın İLERİSİNDEKİ öğeler kaldırılabilir.
 */
export async function removeQueueItem(index: number, trackId?: string): Promise<void> {
  const currentUpNext = useStore.getState().upNextIds;
  const key = trackId;

  if (key && currentUpNext.includes(key)) {
    const newUpNextIds = currentUpNext.filter((id) => id !== key);
    // 1. ANINDA (0ms) İyimser Güncelleme
    useStore.getState().setUpNextIds(newUpNextIds);
    useStore.getState().bumpQueueRevision();
    enqueueNativeSync(newUpNextIds);
  } else {
    // Kütüphane bağlamından silme
    const { queue, activeIndex } = await readQueueState();
    if (index > activeIndex) {
      TrackPlayer.remove(index).catch(() => {});
      schedulePersistQueue();
      useStore.getState().bumpQueueRevision();

      // Kullanıcı bağlamdaki son parçayı da elle sildiyse kuyruk kendiliğinden
      // yeniden dolmasın: otomatik eklemeyi kapat.
      const remainingUpcoming = queue.length - 1 - activeIndex;
      if (remainingUpcoming <= 1 && useStore.getState().upNextIds.length === 0) {
        setManualOnlyQueueMode(true);
      }
    }
  }
}

/**
 * Yalnızca manuel "Sırada" öğelerini kuyruktan çıkarır. Kütüphane bağlamı ve
 * otomatik ekleme davranışı değişmez.
 */
export async function clearUpNextQueue(): Promise<void> {
  useStore.getState().clearUpNext();
  useStore.getState().bumpQueueRevision();
  enqueueNativeSync([]);
}

/**
 * Kuyruğun TAMAMINI temizler: manuel "Sırada" öğeleri, kütüphane bağlamı ve
 * çalan parçanın ardındaki tüm parçalar kaldırılır. Ayrıca otomatik ekleme
 * kapatılır; böylece kuyruk kendiliğinden yeniden dolmaz ve Tümünü Tekrarla
 * yalnızca çalan parça + elle eklenen parçalar arasında döner.
 *
 * Kütüphaneden yeni bir parça çalındığında otomatik ekleme yeniden açılır.
 */
export async function clearPlaybackQueue(): Promise<void> {
  setManualOnlyQueueMode(true);
  trimHistoryOnNextSync = true;
  dropContextOnNextSync = true;

  useStore.getState().clearUpNext();
  useStore.setState({ contextIds: [] });
  setActiveContextOrder([]);
  useStore.getState().bumpQueueRevision();

  enqueueNativeSync([]);

  // Anlık görüntüyü hemen güncelle; uygulama kapatılsa bile açılışta eski
  // kitaplık bağlamı geri gelmez.
  await flushNativeQueueSync();
  await persistQueue();
}

/** "Sırada" bölümü içinde yeniden sıralama (indeksler bölüme görelidir). */
export async function moveUpNext(from: number, to: number): Promise<void> {
  const currentUpNextIds = [...useStore.getState().upNextIds];
  if (from < 0 || to < 0 || from >= currentUpNextIds.length || to >= currentUpNextIds.length) return;
  if (from === to) return;

  const [movedId] = currentUpNextIds.splice(from, 1);
  currentUpNextIds.splice(to, 0, movedId);

  // 1. ANINDA (0ms) İyimser Güncelleme: UI anında parmak bırakıldığı anda yeni sıraya geçer!
  useStore.getState().setUpNextIds(currentUpNextIds);
  useStore.getState().bumpQueueRevision();

  // 2. Arka plan native sync
  enqueueNativeSync(currentUpNextIds);
}

/**
 * Shuffle'ı açar/kapatır.
 *
 * Sıra yeniden kurulurken geçmiş (0..activeIndex) KORUNUR, böylece çalan parça
 * ve konumu değişmez. Manuel "Sırada" öğeleri mevcut parçanın hemen ardında
 * kalır; yalnızca kütüphane bağlamı karıştırılır ya da `contextIds` sırasına
 * göre geri dizilir.
 *
 * Kesintisiz (gapless) oynatma:
 * Yerel oynatıcıda `setQueue` kullanmak yerine `removeUpcomingTracks()` ile
 * yalnızca mevcut çalan parçanın ardındaki parçalar silinir ve yeni sıra
 * `TrackPlayer.add()` ile eklenir. Böylece çalan parça HİÇ DURMAZ, ses kesintisi
 * yaşanmaz.
 */
export async function setShuffle(enabled: boolean, smart: boolean = false): Promise<void> {
  const store = useStore.getState();

  // Dört durumlu model: karışık modlarda tekrar kapalı, düz modda ise
  // (tek şarkı tekrarı seçili değilse) Tümünü Tekrarla.
  const targetRepeatMode = enabled
    ? RepeatMode.Off
    : store.repeatMode === RepeatMode.Track
      ? RepeatMode.Track
      : RepeatMode.Queue;
  if (store.repeatMode !== targetRepeatMode) {
    store.setRepeatMode(targetRepeatMode);
    try {
      await TrackPlayer.setRepeatMode(targetRepeatMode);
    } catch {
      // Player henüz hazır değilse kuyruk güncellemesi sırasında tekrar dener.
    }
  }

  const { queue, activeIndex } = await readQueueState();

  if (queue.length === 0 || activeIndex < 0) {
    store.setIsShuffle(enabled);
    store.setIsSmartShuffle(enabled ? smart : false);
    return;
  }

  const { position } = await TrackPlayer.getProgress();
  const playback = await TrackPlayer.getPlaybackState();
  const wasPlaying =
    playback.state === State.Playing ||
    playback.state === State.Buffering ||
    playback.state === State.Loading;

  const sections = deriveQueueSections(queue, activeIndex, store.upNextIds);
  const history = queue.slice(0, activeIndex + 1);

  let playCounts: Record<string, number> | undefined;
  if (enabled && smart) {
    try {
      playCounts = await getPlayCountsMap();
    } catch {
      // ignore
    }
  }
  const metadataMap = store.metadataMap;
  const currentTrack = queue[activeIndex];
  const currentKey = trackKey(currentTrack);
  const contextTracks = sections.context.map((e) => e.track);
  const seedArtists = queue
    .slice(Math.max(0, activeIndex - 1), activeIndex + 1)
    .map((track) => metadataMap[trackKey(track)]?.artist || track.artist)
    .filter((artist): artist is string => Boolean(artist));

  let upcoming: Track[];
  let baselineIds: string[] | null = null;
  let nextActiveOrder: string[];

  if (!enabled) {
    const ordered = computeUpcomingOrder({
      enabled: false,
      upNextTracks: sections.upNext.map((e) => e.track),
      upcomingContext: contextTracks,
      contextIds: store.contextIds,
      fullQueue: queue,
      smartShuffle: false,
    });
    upcoming = ordered.upcoming;
    baselineIds = ordered.baselineIds;
    nextActiveOrder =
      store.contextIds.length > 0
        ? store.contextIds
        : queue.map((track) => trackKey(track)).filter(Boolean);
  } else {
    const originalIds =
      store.contextIds.length > 0
        ? store.contextIds
        : queue.map((track) => trackKey(track)).filter(Boolean);
    const queueKeySet = new Set(queue.map((track) => trackKey(track)).filter(Boolean));
    const remainingIds = originalIds.filter((id) => id && !queueKeySet.has(id));

    baselineIds = store.contextIds.length === 0 ? originalIds : null;

    let orderedContextIds: string[];
    if (smart) {
      const firstChunk = smartShuffleArray(contextTracks, {
        playCounts,
        getArtist: (track) =>
          metadataMap[trackKey(track)]?.artist || track.artist,
        seedArtists,
        seedPlayCount: playCounts?.[currentKey],
      });
      const tailArtists = firstChunk
        .slice(-2)
        .map((track) => metadataMap[trackKey(track)]?.artist || track.artist)
        .filter((artist): artist is string => Boolean(artist));

      const remaining = smartShuffleArray(
        remainingIds.map((id) => ({ id, artist: metadataMap[id]?.artist })),
        {
          playCounts,
          getArtist: (track) => track.artist,
          seedArtists: tailArtists,
        }
      ).map((track) => track.id);

      orderedContextIds = [...firstChunk.map(trackKey), ...remaining];
      upcoming = [...sections.upNext.map((e) => e.track), ...firstChunk];
    } else {
      const firstChunk = shuffleArray(contextTracks);
      orderedContextIds = [
        ...firstChunk.map(trackKey),
        ...shuffleArray(remainingIds),
      ];
      upcoming = [...sections.upNext.map((e) => e.track), ...firstChunk];
    }

    nextActiveOrder = currentKey
      ? [currentKey, ...orderedContextIds.filter((id) => id && id !== currentKey)]
      : orderedContextIds;
  }

  setActiveContextOrder(nextActiveOrder);

  try {
    // Çalan parçayı durdurmadan ve sıfırlamadan sıradaki parçaları güncelle
    await TrackPlayer.removeUpcomingTracks();
    if (upcoming.length > 0) {
      await TrackPlayer.add(
        toPlayableTracks(upcoming.map((track) => ({ ...track, artwork: undefined })) as Track[])
      );
    }
  } catch (err) {
    console.warn('Seamless queue update failed, falling back to setQueue', err);
    const newQueue = [...history, ...upcoming].map((track, index) => ({
      ...track,
      artwork: index === activeIndex ? track.artwork : undefined,
    }));
    await TrackPlayer.setQueue(toPlayableTracks(newQueue));
    if (activeIndex > 0) {
      await TrackPlayer.skip(activeIndex);
    }
    if (position > 0) {
      await TrackPlayer.seekTo(position);
    }
    if (wasPlaying) {
      await TrackPlayer.play();
    } else {
      await TrackPlayer.pause();
    }
  }

  // Tek `set`: persist her set'te tüm store'u yazdığı için birleştiriyoruz.
  useStore.setState({
    isShuffle: enabled,
    isSmartShuffle: enabled ? smart : false,
    ...(baselineIds ? { contextIds: baselineIds } : {}),
  });
  await persistQueue();
}

let isCyclingPlaybackMode = false;

/**
 * Verilen oynatma modunu **hemen** uygular.
 *
 * Ayarlar'daki "Varsayılan oynatma modu" değiştirildiğinde çağrılır: kullanıcı
 * seçimi yaptığı anda oynatıcı da o moda geçer (yeniden başlatmayı beklemez).
 * `cyclePlaybackMode`'dan farkı hedef modun dışarıdan verilmesidir.
 */
export async function applyPlaybackMode(mode: PlaybackMode): Promise<void> {
  const store = useStore.getState();
  const targets = playbackModeTargets(mode);
  const repeat = targets.repeatOne
    ? RepeatMode.Track
    : targets.shuffle
      ? RepeatMode.Off
      : RepeatMode.Queue;

  // Kuyruğu karıştıran geçişlerde önce tekrar modu kurulur: `setShuffle`
  // tekrar modunu mevcut değere göre yeniden hesapladığı için sıra önemli.
  store.setRepeatMode(repeat);
  await TrackPlayer.setRepeatMode(repeat);
  if (store.isShuffle !== targets.shuffle || store.isSmartShuffle !== targets.smartShuffle) {
    await setShuffle(targets.shuffle, targets.smartShuffle);
  }
  store.bumpQueueRevision();
}

/**
 * 4 Aşamalı Oynatma Modu Döngüsü:
 * 1. Tümünü Tekrarla (Repeat All): isShuffle = false, repeatMode = RepeatMode.Queue
 * 2. Karıştır (Classic Shuffle): isShuffle = true, isSmartShuffle = false, repeatMode = RepeatMode.Off
 * 3. Akıllı Karıştır (Smart Shuffle): isShuffle = true, isSmartShuffle = true, repeatMode = RepeatMode.Off
 * 4. Aynı Şarkıyı Tekrarla (Repeat Track): isShuffle = false, repeatMode = RepeatMode.Track
 * Tekrar basıldığında -> 1. Tümünü Tekrarla durumuna döner.
 */
export async function cyclePlaybackMode(): Promise<void> {
  if (isCyclingPlaybackMode) return;
  isCyclingPlaybackMode = true;
  try {
    const store = useStore.getState();
    const { isShuffle, isSmartShuffle, repeatMode } = store;
    const mode = getPlaybackMode({
      isShuffle,
      isSmartShuffle,
      isRepeatOne: repeatMode === RepeatMode.Track,
    });

    switch (mode) {
      case 'shuffle':
        // 2 (Karıştır) -> 3 (Akıllı Karıştır)
        store.setRepeatMode(RepeatMode.Off);
        await TrackPlayer.setRepeatMode(RepeatMode.Off);
        await setShuffle(true, true);
        break;

      case 'smart':
        // 3 (Akıllı Karıştır) -> 4 (Tek Şarkı Tekrarla)
        // Önce tek şarkı tekrarına geç; aksi halde shuffle kapanırken
        // ara durum "Tümünü Tekrarla" olarak görünüp ikon bir an değişir.
        store.setRepeatMode(RepeatMode.Track);
        await TrackPlayer.setRepeatMode(RepeatMode.Track);
        await setShuffle(false, false);
        break;

      case 'repeat-one':
        // 4 (Tek Şarkı Tekrarla) -> 1 (Tümünü Tekrarla)
        if (isShuffle) {
          await setShuffle(false, false);
        }
        store.setRepeatMode(RepeatMode.Queue);
        await TrackPlayer.setRepeatMode(RepeatMode.Queue);
        store.bumpQueueRevision();
        break;

      case 'repeat-all':
      default:
        // 1 (Tümünü Tekrarla) -> 2 (Klasik Karıştır)
        store.setRepeatMode(RepeatMode.Off);
        await TrackPlayer.setRepeatMode(RepeatMode.Off);
        await setShuffle(true, false);
        break;
    }
  } finally {
    isCyclingPlaybackMode = false;
  }
}

/**
 * Çalınan parça manuel kuyruktan geldiyse listeden düşürür.
 * Aktif parça değiştiğinde çağrılır (O(1), kuyruğu yeniden okumaz).
 */
export function markUpNextConsumed(track: { id?: string; url?: string } | null | undefined): void {
  const key = trackKey(track);
  if (!key) return;
  const ids = useStore.getState().upNextIds;
  if (ids.includes(key)) {
    useStore.getState().setUpNextIds(ids.filter((id) => id !== key));
    persistQueue().catch(() => {});
    useStore.getState().bumpQueueRevision();
  }
}

/**
 * Parça nesnesinden (veya id/url) kütüphanedeki kanonik MediaLibrary Asset ID'sini bulur.
 */
export function resolveTrackId(
  track: Track | QueueTrack | { id?: string; url?: string } | null | undefined,
  allAssets = useStore.getState().allAssets
): string {
  if (!track) return '';
  const rawId = String(track.id ?? track.url ?? '').trim();
  const rawUrl = String(track.url ?? '').trim();
  if (!rawId && !rawUrl) return '';

  const matched = allAssets.find(
    (a) => a.id === rawId || a.uri === rawId || (rawUrl && a.uri === rawUrl)
  );
  return matched ? matched.id : rawId;
}

/**
 * Parçanın çalınamaz olarak işaretlenip işaretlenmediğini kontrol eder.
 */
export function isTrackInUnplayable(
  track: Track | QueueTrack | { id?: string; url?: string } | null | undefined,
  unplayableIds: string[],
  allAssets = useStore.getState().allAssets
): boolean {
  if (!track) return true;
  const canonicalId = resolveTrackId(track, allAssets);
  if (canonicalId && unplayableIds.includes(canonicalId)) return true;

  const rawId = String(track.id ?? '').trim();
  if (rawId && unplayableIds.includes(rawId)) return true;

  const rawUrl = String(track.url ?? '').trim();
  if (rawUrl && unplayableIds.includes(rawUrl)) return true;

  return false;
}

let lastAttemptedTrack: Track | QueueTrack | null = null;
let lastAttemptedIndex: number = -1;

export function recordAttemptedTrack(
  track: Track | QueueTrack | { id?: string; url?: string } | null | undefined,
  index?: number
): void {
  if (track) {
    lastAttemptedTrack = track as Track | QueueTrack;
  }
  if (typeof index === 'number' && index >= 0) {
    lastAttemptedIndex = index;
  }
}

export function clearSessionFailedTracks(): void {
  // Geriye dönük uyumluluk için dışa aktarım korunur
}

let errorHandlingQueue = Promise.resolve();

/** Aynı anda yalnızca tek bir köprü onarımı çalışsın. */
let bridgeRecoveryInFlight = false;
let bridgeRecoveryWindowStart = 0;
let bridgeRecoveryAttempts = 0;
const BRIDGE_RECOVERY_WINDOW_MS = 60_000;
const BRIDGE_RECOVERY_MAX_ATTEMPTS = 3;

/** Hatayı tek satırda tanımlar (tanılama günlüğü + köprü kaybı tespiti). */
function describePlaybackError(error: unknown): string {
  if (error == null) return 'none';
  if (typeof error === 'string') return error;
  if (typeof error === 'object') {
    const candidate = error as { code?: unknown; message?: unknown };
    const code = typeof candidate.code === 'string' ? candidate.code : '';
    const message = typeof candidate.message === 'string' ? candidate.message : '';
    const merged = [code, message].filter(Boolean).join(' ');
    if (merged) return merged;
  }
  try {
    return String(error);
  } catch {
    return 'unknown';
  }
}

/**
 * Native köprünün koptuğunu bildiren hatalar.
 *
 * Android tarafı servis bağlı değilken `player_not_initialized` ile reddeder.
 * Bu, parçanın bozuk olduğu anlamına GELMEZ: uzun süre arka planda kalan
 * uygulamada Android bağlı arka plan servisini geri kazanıp yeniden
 * oluşturabiliyor. Böyle bir hatada parçayı "çalınamaz" işaretlemek kütüphaneyi
 * haksız yere kirletir ve sorunu çözmez; doğru davranış oynatıcıyı yeniden
 * kurmaktır.
 */
function isPlayerBridgeLossError(error: unknown): boolean {
  const text = describePlaybackError(error).toLowerCase();
  return text.includes('player_not_initialized') || text.includes('not initialized');
}

async function processPlaybackError(
  error?: unknown,
  failedTrackHint?: Track | QueueTrack | null,
  failedIndexHint?: number
): Promise<void> {
  try {
    const errorSummary = describePlaybackError(error);

    /*
     * Köprü kaybı: parça değil oynatıcı sorunlu. Oynatıcıyı yeniden kur,
     * kuyruğu anlık görüntüden geri yükle ve bir kez çalmayı dene. Parça
     * "çalınamaz" olarak İŞARETLENMEZ; aksi halde tek bir servis geri kazanımı
     * tüm kütüphaneyi lekeleyebilir.
     */
    if (isPlayerBridgeLossError(error)) {
      recordEvent('playback-error', `bridge-loss: ${errorSummary}`);

      if (bridgeRecoveryInFlight) return;
      const now = Date.now();
      if (now - bridgeRecoveryWindowStart > BRIDGE_RECOVERY_WINDOW_MS) {
        bridgeRecoveryWindowStart = now;
        bridgeRecoveryAttempts = 0;
      }
      if (bridgeRecoveryAttempts >= BRIDGE_RECOVERY_MAX_ATTEMPTS) {
        recordEvent('playback-error', 'bridge-loss-unrecovered');
        try {
          await TrackPlayer.pause();
        } catch {
          // Köprü hâlâ ölü olabilir; yoksay.
        }
        return;
      }
      bridgeRecoveryAttempts += 1;

      bridgeRecoveryInFlight = true;
      try {
        const recovered = await requestPlayerRepair();
        recordEvent('playback-recover', recovered ? 'ok' : 'failed');
        if (recovered) {
          await TrackPlayer.play().catch(() => {});
        }
      } finally {
        bridgeRecoveryInFlight = false;
      }
      return;
    }

    const queue = await TrackPlayer.getQueue();
    if (!queue || queue.length === 0) {
      recordEvent('playback-error', `empty-queue: ${errorSummary}`);
      await TrackPlayer.pause();
      return;
    }

    const activeTrack = await TrackPlayer.getActiveTrack().catch(() => null);
    const rawIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
    const activeIndex =
      typeof failedIndexHint === 'number' && failedIndexHint >= 0
        ? failedIndexHint
        : typeof rawIndex === 'number' && rawIndex >= 0
        ? rawIndex
        : lastAttemptedIndex >= 0 && lastAttemptedIndex < queue.length
        ? lastAttemptedIndex
        : 0;
    const currentTrack =
      failedTrackHint ||
      activeTrack ||
      lastAttemptedTrack ||
      (activeIndex >= 0 && activeIndex < queue.length ? queue[activeIndex] : null);

    const allAssets = useStore.getState().allAssets;
    const failedTrackId = resolveTrackId(currentTrack, allAssets);
    const failedKey = trackKey(currentTrack);
    const idToMark = failedTrackId || failedKey;

    const store = useStore.getState();

    // Mükerrer / Stale Hata Koruması:
    // Eğer bu parça zaten çalınamaz olarak işaretlenmişse:
    if (idToMark && store.unplayableTrackIds.includes(idToMark)) {
      // Eğer oynatıcı şu an bu parçada DEĞİLSE (yani önceki bir skip başarılı olmuş ve
      // oynatıcı başka bir parçaya geçmişse), gelen bu hata eski parçadan kalan gecikmiş
      // mükerrer bir hatadır. Yeni ve masum parçayı etkilememek için hemen çık.
      const nowActive = await TrackPlayer.getActiveTrack();
      const nowActiveKey = trackKey(nowActive);
      const nowActiveId = resolveTrackId(nowActive, allAssets);
      if (
        (nowActiveKey && nowActiveKey !== failedKey && nowActiveKey !== failedTrackId) ||
        (nowActiveId && nowActiveId !== failedTrackId && nowActiveId !== failedKey)
      ) {
        return;
      }
    }

    // Şarkıyı sessizce çalınamaz ve gizli olarak işaretle (kütüphaneden anında kalkar)
    if (idToMark) {
      store.markTrackUnplayable(idToMark);
      recordEvent('playback-unplayable', `${idToMark}: ${errorSummary}`);
    }

    // Başarısız olan parçanın kuyruktaki tam indeksini belirle
    let currentIndex = -1;
    if (typeof failedIndexHint === 'number' && failedIndexHint >= 0 && failedIndexHint < queue.length) {
      currentIndex = failedIndexHint;
    } else if (failedKey) {
      currentIndex = queue.findIndex(
        (t) => trackKey(t) === failedKey || (failedTrackId && resolveTrackId(t, allAssets) === failedTrackId)
      );
    }
    if (currentIndex === -1) {
      currentIndex = activeIndex >= 0 && activeIndex < queue.length ? activeIndex : 0;
    }

    const currentUnplayableIds = useStore.getState().unplayableTrackIds;
    const isTrackUnplayable = (t: Track): boolean => {
      if (!t) return true;
      return isTrackInUnplayable(t, currentUnplayableIds, allAssets);
    };

    const isQueueRepeat = store.repeatMode === RepeatMode.Queue;
    const nextPlayableIndex = findNextPlayableIndex(
      queue,
      currentIndex,
      isTrackUnplayable,
      isQueueRepeat
    );

    // Güvenlik Önlemi: Kuyruk tükendi veya tüm parçalar bozuksa sonsuz döngüye girmeden dur
    if (nextPlayableIndex === -1) {
      console.warn('[queueController] Kuyruk tükendi veya çalınabilir parça kalmadı. Oynatma durduruluyor.');
      recordEvent('playback-error', `no-playable-next: ${errorSummary}`);
      await TrackPlayer.pause();
      return;
    }

    // Bildirim veya toast çıkarmadan SESSİZCE sıradaki parçaya atla
    try {
      await TrackPlayer.skip(nextPlayableIndex);
      await TrackPlayer.play();
    } catch (skipErr) {
      console.warn('[queueController] Sonraki parçaya geçiş hatası:', skipErr);
      const failedCandidate = queue[nextPlayableIndex];
      if (failedCandidate) {
        const cId = resolveTrackId(failedCandidate, allAssets) || trackKey(failedCandidate);
        if (cId) {
          useStore.getState().markTrackUnplayable(cId);
        }
      }
      // Rekürsif devam: bir sonraki parçayı dene
      await processPlaybackError(skipErr, failedCandidate, nextPlayableIndex);
    }
  } catch (err) {
    console.warn('[queueController] processPlaybackError yakalanan hata:', err);
    try {
      await TrackPlayer.pause();
    } catch {
      // ignore
    }
  }
}

/**
 * Çalma hatası meydana geldiğinde (Event.PlaybackError veya play() istisnası) çağrılır.
 * Eşzamanlı çağrıları Promise zinciriyle sıraya sokarak yarış durumlarını ve mükerrer atlamaları önler.
 */
export function handlePlaybackError(
  error?: unknown,
  failedTrackHint?: Track | QueueTrack | null,
  failedIndexHint?: number
): Promise<void> {
  errorHandlingQueue = errorHandlingQueue
    .then(() => processPlaybackError(error, failedTrackHint, failedIndexHint))
    .catch((err) => {
      console.warn('[queueController] handlePlaybackError zincir hatası:', err);
    });
  return errorHandlingQueue;
}
