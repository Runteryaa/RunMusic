import { Platform, PermissionsAndroid, AppState } from 'react-native';
import TrackPlayer, {
  Capability,
  AppKilledPlaybackBehavior,
  Track,
  Event,
  State,
  RepeatMode,
} from 'react-native-track-player';
import { getQueueSnapshot, getLastPlayback } from './playbackStorage';
import { toPlayableTrack, toPlayableTracks } from './playbackUri';
import { useStore } from '../store/useStore';
import { useThemeStore } from '../store/useThemeStore';
import { useRemoteConnectStore } from '../store/useRemoteConnectStore';
import {
  handlePlaybackError,
  rebuildActiveContextOrderFromCurrentQueue,
  setManualOnlyQueueMode,
} from './queueController';
import { initAudioEffects } from './audioEffectsService';
import { playbackModeTargets } from './queueMath';
import { ensureActiveTrackArtwork } from './activeTrackArtwork';
import { resolveDisplayMetadata } from './displayMetadata';
import { recordEvent } from './memoryDiagnostics';
import { registerPlayerRepairHandler } from './playerRepairBridge';

let MusicWidgetModule: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MusicWidgetModule = require('../../modules/music-widget/src/MusicWidgetModule').default;
} catch {
  // Ignored
}

export const PLAYBACK_CAPABILITIES: Capability[] = [
  Capability.Play,
  Capability.Pause,
  Capability.SkipToNext,
  Capability.SkipToPrevious,
  Capability.SeekTo,
];

export const NOTIFICATION_CAPABILITIES: Capability[] = [
  Capability.Play,
  Capability.Pause,
  Capability.SkipToNext,
  Capability.SkipToPrevious,
  Capability.SeekTo,
];

export const COMPACT_CAPABILITIES: Capability[] = [
  Capability.Play,
  Capability.Pause,
  Capability.SkipToNext,
  Capability.SkipToPrevious,
];

export function getTrackPlayerOptions(keepPlaying?: boolean) {
  const shouldKeepPlaying =
    keepPlaying !== undefined
      ? keepPlaying
      : useStore.getState().preferences?.keepPlayingWhenAppKilled ?? true;

  const behavior = shouldKeepPlaying
    ? AppKilledPlaybackBehavior.ContinuePlayback
    : AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification;

  return {
    capabilities: PLAYBACK_CAPABILITIES,
    notificationCapabilities: NOTIFICATION_CAPABILITIES,
    compactCapabilities: COMPACT_CAPABILITIES,
    progressUpdateEventInterval: 2,
    appKilledPlaybackBehavior: behavior,
    android: {
      appKilledPlaybackBehavior: behavior,
    },
  };
}

export async function syncAppKilledPlaybackBehavior(keepPlaying?: boolean): Promise<void> {
  try {
    const isReady = await setupTrackPlayerIfNeeded();
    if (!isReady) return;
    await TrackPlayer.updateOptions(getTrackPlayerOptions(keepPlaying));
  } catch (e) {
    console.warn('[playerBootstrap] syncAppKilledPlaybackBehavior error:', e);
  }
}

let isPlayerInitializing = false;
let isPlayerInitialized = false;
let isGlobalListenersAttached = false;
/**
 * Varsayılan oynatma modu (karıştır/tekrar) yalnızca OTURUMUN İLK
 * kurulumunda uygulanır. Onarım amaçlı yeniden kurulumda uygulanırsa
 * kullanıcının o an seçtiği mod (ör. karıştır) habersiz sıfırlanırdı.
 */
let hasAppliedDefaultMode = false;

/**
 * Kurulumun kendisi (native köprü çağrısı) yanıt vermezse kilit sonsuza kadar
 * `true` kalırdı: sonraki tüm çağrılar bitmeyen bir beklemeye girip oynatıcıyı
 * kalıcı olarak "ölü" bırakıyordu. Bu süre aşılırsa kilidi bırakıp devam
 * ediyoruz; çağıran taraf normal akışına döner, bir sonraki deneme yeniden
 * kurulumu dener.
 */
const SETUP_TIMEOUT_MS = 12000;
/** Başka bir kurulum sürerken beklenecek en uzun süre. */
const INIT_WAIT_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, ms);
    promise
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      });
  });
}

export function attachGlobalPlayerEventListeners(): void {
  if (isGlobalListenersAttached) return;
  isGlobalListenersAttached = true;

  TrackPlayer.addEventListener(Event.PlaybackError, async (event) => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      return;
    }
    console.warn('[playerBootstrap] PlaybackError event received:', event);
    const activeTrack = await TrackPlayer.getActiveTrack().catch(() => null);
    const activeIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
    await handlePlaybackError(event, activeTrack, typeof activeIndex === 'number' ? activeIndex : undefined);
  });

  TrackPlayer.addEventListener(Event.PlaybackState, async (event) => {
    if (event.state === State.Error) {
      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        return;
      }
      console.warn('[playerBootstrap] PlaybackState is Error:', event);
      const activeTrack = await TrackPlayer.getActiveTrack().catch(() => null);
      const activeIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
      await handlePlaybackError(event, activeTrack, typeof activeIndex === 'number' ? activeIndex : undefined);
    }
  });
}

export async function setupTrackPlayerIfNeeded(): Promise<boolean> {
  if (isPlayerInitialized) return true;
  if (isPlayerInitializing) {
    const deadline = Date.now() + INIT_WAIT_TIMEOUT_MS;
    while (isPlayerInitializing && Date.now() < deadline) {
      await new Promise((res) => setTimeout(res, 50));
    }
    // Kurulum takıldıysa kilidi zorla bırak ki oynatıcı kalıcı olarak kilitli
    // kalmasın; aşağıdaki ilk çağrı yeniden kurulumu deneyecek.
    if (isPlayerInitializing) isPlayerInitializing = false;
    return isPlayerInitialized;
  }

  isPlayerInitializing = true;
  try {
    /*
     * `setupPlayer()` yanıt vermezse süreç kilitlenmesin: en fazla
     * SETUP_TIMEOUT_MS bekle, sonra devam et (zaten kurulmuş olabilir).
     *
     * Ret nedeni ayrıca incelenir:
     * - `player_already_initialized`: native taraf zaten hazır. Devam edilir;
     *   aksi halde `isPlayerInitialized` sonsuza kadar `false` kalır ve her
     *   oynatma denemesi boşa bir kurulum çağrısı yapar.
     * - `android_cannot_setup_player_in_background`: Android arka planda
     *   kuruluma izin vermez. Başarısız dönülür ki bayrak `false` kalsın ve
     *   uygulama öne geldiğinde kurulum yeniden denensin.
     */
    const setupPromise = TrackPlayer.setupPlayer();
    const setupSettled = setupPromise.then(
      () => ({ ok: true as const, error: null }),
      (error: unknown) => ({ ok: false as const, error })
    );
    const setupResult = await withTimeout(setupSettled, SETUP_TIMEOUT_MS);

    if (setupResult && !setupResult.ok) {
      const setupErrorText = String(
        (setupResult.error as { code?: unknown; message?: unknown })?.code ??
          (setupResult.error as { message?: unknown })?.message ??
          setupResult.error ??
          ''
      ).toLowerCase();
      if (setupErrorText.includes('cannot_setup_player_in_background')) {
        console.warn('[playerBootstrap] setup rejected: app is in background');
        return false;
      }
      if (!setupErrorText.includes('already_initialized')) {
        console.warn('[playerBootstrap] setup error (devam ediliyor):', setupResult.error);
      }
    }

    if (Platform.OS === 'android' && Platform.Version >= 33) {
      // İzin diyaloğu oynatıcının kurulmasını bekletmesin. Medya bildirimi
      // POST_NOTIFICATIONS verilmese de gösterilebilir; sonucu beklemeye gerek yok.
      PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as any).catch(() => {
        // ignore
      });
    }

    try {
      await TrackPlayer.updateOptions(getTrackPlayerOptions());

      const store = useStore.getState();
      /*
       * Varsayılan oynatma modu (Ayarlar → Varsayılan oynatma modu).
       *
       * Önceden mod, son oturumdan kalan `isShuffle`/`repeatMode` değerlerinden
       * türetiliyordu. Artık kullanıcı açıkça seçebiliyor: açılışta bayraklar ve
       * tekrar modu tek bir moda göre kurulur. Kuyruk henüz kurulmadığı için
       * `setShuffle` (yeniden karıştırma) çağrılmaz; yalnızca store bayrakları
       * yazılır, sıra kuyruk geri yüklendiğinde buna göre kurulur.
       */
      const defaultMode = store.preferences.defaultPlaybackMode;
      const targets = playbackModeTargets(defaultMode);
      const wantShuffle = targets.shuffle;
      const wantSmartShuffle = targets.smartShuffle;
      const savedRepeatMode = targets.repeatOne
        ? RepeatMode.Track
        : wantShuffle
          ? RepeatMode.Off
          : RepeatMode.Queue;

      if (!hasAppliedDefaultMode) {
        hasAppliedDefaultMode = true;
        if (store.isShuffle !== wantShuffle) store.setIsShuffle(wantShuffle);
        if (store.isSmartShuffle !== wantSmartShuffle) store.setIsSmartShuffle(wantSmartShuffle);
        if (savedRepeatMode !== store.repeatMode) {
          store.setRepeatMode(savedRepeatMode);
        }
        await TrackPlayer.setRepeatMode(savedRepeatMode);
      } else {
        // Onarım amaçlı yeniden kurulumda kullanıcının o anki modu korunur.
        await TrackPlayer.setRepeatMode(store.repeatMode);
      }
    } catch {
      // ignore
    }

    attachGlobalPlayerEventListeners();

    isPlayerInitialized = true;
    // Kayıtlı EQ / preamp / ReplayGain ayarlarını oynatıcıya bağla.
    initAudioEffects();
    return true;
  } catch (e) {
    console.warn('[playerBootstrap] setup error:', e);
    return false;
  } finally {
    isPlayerInitializing = false;
  }
}

/**
 * Native oynatıcının gerçekten ayakta olup olmadığını ölçer.
 *
 * En ucuz köprü çağrısı kullanılır. Oynatıcı yok edilmişse (ör. Android, bağlı
 * arka plan servisini geri kazanıp yeniden oluşturduğunda) bu çağrı reddedilir.
 */
async function isNativePlayerAlive(): Promise<boolean> {
  try {
    await TrackPlayer.getPlaybackState();
    return true;
  } catch {
    return false;
  }
}

/**
 * Oynatma başlatmadan önce oynatıcının kullanılabilir olduğundan emin olur.
 *
 * NEDEN: `isPlayerInitialized` süreç ömrü boyunca `true` kalıyordu. Android,
 * uzun süre arka planda kalan uygulamalarda bağlı servisi geri kazanıp yeniden
 * oluşturabiliyor; bu durumda native oynatıcı yok edilmiş olur ama bayrak
 * `true` kaldığı için `setupPlayer()` bir daha çağrılmıyordu. Sonuç: oynatma
 * kısa bir an başlıyor gibi görünüp kendiliğinden susuyor, ardından gelen her
 * `play()` sessizce başarısız oluyor ve sorun uygulama tamamen kapatılıp
 * yeniden açılana kadar sürüyordu.
 */
export async function ensurePlayerReady(): Promise<boolean> {
  if (isPlayerInitialized && (await isNativePlayerAlive())) return true;

  if (isPlayerInitialized) {
    /*
     * Android yalnızca ÖN PLANDA `setupPlayer()` çağrısına izin verir
     * (`android_cannot_setup_player_in_background`). Arka planda onarım
     * denenmez; bayrak da bozulmaz, böylece uygulama öne geldiğinde tek
     * seferlik onarım yapılır.
     */
    if (AppState.currentState !== 'active') return true;

    // Bayrak yanlış: native oynatıcı ayakta değil. Yeniden kuruluma izin ver.
    isPlayerInitialized = false;
    isPlayerInitializing = false;
    try {
      // Tanılama: bir sonraki çökme raporunda/oturum günlüğünde görünsün.
      recordEvent('player-reinit', 'native-player-unreachable');
    } catch {
      // Tanılama asla oynatma akışını etkilemez.
    }
  }

  const ready = await setupTrackPlayerIfNeeded();
  if (ready) {
    // Yeniden kurulumda native kuyruk kayboldu: geri yükleme tekrar denenebilsin.
    restoreQueuePromise = null;
  }
  return ready;
}

let restoreQueuePromise: Promise<boolean> | null = null;

/**
 * Aynı anda birden fazla yerden (arayüz, widget servisi, derin bağlantı)
 * çağrıldığında kuyruğu iki kez kurmaya çalışmayı engeller.
 */
export function restoreQueueIfNeeded(): Promise<boolean> {
  if (!restoreQueuePromise) {
    restoreQueuePromise = doRestoreQueueIfNeeded()
      .then((restored) => {
        // Boş/başarısız sonuçta sonraki çağrı yeniden deneyebilsin.
        if (!restored) restoreQueuePromise = null;
        return restored;
      })
      .catch((err) => {
        restoreQueuePromise = null;
        throw err;
      });
  }
  return restoreQueuePromise;
}

async function doRestoreQueueIfNeeded(): Promise<boolean> {
  await setupTrackPlayerIfNeeded();

  try {
    const playbackState = await TrackPlayer.getPlaybackState().catch(() => null);
    const isPlayingOrBuffering =
      playbackState?.state === State.Playing || playbackState?.state === State.Buffering;
    if (isPlayingOrBuffering) {
      return true; // Asla aktif çalan kuyruğu ezme!
    }

    const currentQueue = await TrackPlayer.getQueue();
    if (currentQueue && currentQueue.length > 0) {
      const snapshot = await getQueueSnapshot().catch(() => null);
      if (snapshot?.manualOnlyQueue) {
        setManualOnlyQueueMode(true);
      }
      if (snapshot && useStore.getState().contextIds.length === 0) {
        useStore.setState({
          contextIds: snapshot.contextIds ?? currentQueue.map((t) => t.id),
          upNextIds: snapshot.upNextIds ?? [],
          isShuffle: Boolean(snapshot.isShuffle),
        });
      }
      await rebuildActiveContextOrderFromCurrentQueue();
      return true; // Zaten yüklü
    }
  } catch {
    // ignore
  }

  try {
    const [snapshot, lastPlayback] = await Promise.all([
      getQueueSnapshot(),
      getLastPlayback(),
    ]);

    const restoreQueue = useStore.getState().preferences?.restoreQueueOnLaunch ?? true;

    if (restoreQueue && snapshot && snapshot.queue && snapshot.queue.length > 0) {
      // Kullanıcı biz yüklerken bir parçaya dokunduysa eski kuyruğu geri
      // getirip onun seçimini ezmeyelim.
      const queueBeforeRestore = await TrackPlayer.getQueue().catch(() => []);
      const playbackBeforeRestore = await TrackPlayer.getPlaybackState().catch(() => null);
      const isPlayingBeforeRestore =
        playbackBeforeRestore?.state === State.Playing ||
        playbackBeforeRestore?.state === State.Buffering;
      if (queueBeforeRestore.length > 0 || isPlayingBeforeRestore) {
        return true;
      }

      let targetIndex = -1;
      if (lastPlayback?.trackId) {
        targetIndex = snapshot.queue.findIndex(
          (t) => (t.id && t.id === lastPlayback.trackId) || (t.url && t.url === lastPlayback.trackId)
        );
      }
      if (targetIndex < 0 && lastPlayback?.track) {
        const pTrack = lastPlayback.track;
        targetIndex = snapshot.queue.findIndex(
          (t) => (t.id && t.id === pTrack.id) || (t.url && t.url === pTrack.url)
        );
      }
      if (
        targetIndex < 0 &&
        typeof lastPlayback?.trackIndex === 'number' &&
        lastPlayback.trackIndex >= 0 &&
        lastPlayback.trackIndex < snapshot.queue.length
      ) {
        targetIndex = lastPlayback.trackIndex;
      }
      if (
        targetIndex < 0 &&
        typeof snapshot.activeIndex === 'number' &&
        snapshot.activeIndex >= 0 &&
        snapshot.activeIndex < snapshot.queue.length
      ) {
        targetIndex = snapshot.activeIndex;
      }
      if (targetIndex < 0) {
        targetIndex = 0;
      }

      // Restore the queue without per-track artwork; only the restored active
      // track may carry its cover. Other covers are resolved when they become
      // active so background playback does not retain the whole queue's art.
      const restoredQueue = snapshot.queue.map((track, index) => ({
        ...track,
        artwork: index === targetIndex ? track.artwork : undefined,
      }));
      await TrackPlayer.setQueue(toPlayableTracks(restoredQueue as Track[]));

      if (targetIndex >= 0 && targetIndex < snapshot.queue.length) {
        try {
          await TrackPlayer.skip(targetIndex);
        } catch (skipErr) {
          console.warn('[playerBootstrap] skip error:', skipErr);
        }
      }

      if (targetIndex >= 0 && targetIndex < snapshot.queue.length) {
        ensureActiveTrackArtwork(snapshot.queue[targetIndex] as Track, targetIndex).catch(() => {});
      }

      const isMatchedWithLastPlayback =
        targetIndex >= 0 &&
        lastPlayback?.trackId &&
        (snapshot.queue[targetIndex]?.id === lastPlayback.trackId ||
          snapshot.queue[targetIndex]?.url === lastPlayback.trackId);

      const resumeAt = isMatchedWithLastPlayback
        ? (lastPlayback?.position ?? snapshot.position)
        : (snapshot.position ?? lastPlayback?.position ?? 0);

      if (resumeAt && resumeAt > 0) {
        try {
          await TrackPlayer.seekTo(resumeAt);
        } catch (seekErr) {
          console.warn('[playerBootstrap] seek error:', seekErr);
        }
      }

      if (snapshot.manualOnlyQueue) {
        setManualOnlyQueueMode(true);
      }

      const restoredContextIds = snapshot.manualOnlyQueue
        ? []
        : snapshot.contextIds && snapshot.contextIds.length > 0
          ? snapshot.contextIds
          : snapshot.queue.map((t) => t.id);

      useStore.setState({
        upNextIds: snapshot.upNextIds ?? [],
        contextIds: restoredContextIds,
        isShuffle: Boolean(snapshot.isShuffle),
        playedHistory: [],
      });
      await rebuildActiveContextOrderFromCurrentQueue();

      // Widget'ı geri yüklenen parçayla güncelle
      const activeTrack = snapshot.queue[targetIndex] || snapshot.queue[0];
      if (MusicWidgetModule && MusicWidgetModule.updateWidget && activeTrack) {
        try {
          const theme = useThemeStore.getState().theme;
          // Oyuncu ekranıyla aynı isim: düzenlenmiş meta varsa o kazanır.
          const displayMeta = resolveDisplayMetadata(activeTrack);
          MusicWidgetModule.updateWidget(
            displayMeta.title,
            displayMeta.artist,
            displayMeta.artwork,
            false,
            theme.primary || '#212121'
          );
        } catch {
          // ignore
        }
      }

      return true;
    } else if (lastPlayback && lastPlayback.track) {
      await TrackPlayer.add([toPlayableTrack(lastPlayback.track as Track)]);
      try {
        await TrackPlayer.skip(0);
      } catch {
        // ignore
      }
      if (lastPlayback.position && lastPlayback.position > 0) {
        await TrackPlayer.seekTo(lastPlayback.position);
      }
      ensureActiveTrackArtwork(lastPlayback.track as Track, 0).catch(() => {});
      if (MusicWidgetModule && MusicWidgetModule.updateWidget && lastPlayback.track) {
        try {
          const theme = useThemeStore.getState().theme;
          // Oyuncu ekranıyla aynı isim: düzenlenmiş meta varsa o kazanır.
          const displayMeta = resolveDisplayMetadata(lastPlayback.track as Track);
          MusicWidgetModule.updateWidget(
            displayMeta.title,
            displayMeta.artist,
            displayMeta.artwork,
            false,
            theme.primary || '#212121'
          );
        } catch {
          // ignore
        }
      }
      return true;
    }
  } catch (restoreErr) {
    console.warn('[playerBootstrap] restore error:', restoreErr);
  }
  return false;
}

/**
 * Native kuyruk boşsa anlık görüntüden geri yüklemeyi ZORLAR.
 *
 * NEDEN GEREKLİ: `restoreQueueIfNeeded()` sonucu önbelleğe alır. Uygulama
 * çalışırken Android bağlı arka plan servisini geri kazanıp yeniden
 * oluşturursa native kuyruk boşalır ama JS önbelleği "geri yüklendi" demeye
 * devam eder; bu yüzden önbellek bırakılmadan gerçek geri yükleme çalışmaz.
 *
 * Yalnızca native kuyruk TAMAMEN boşken devreye girer; çalan/duraklatılmış bir
 * kuyruğu asla ezmez. Kayıtlı anlık görüntü yoksa hiçbir şey yapmaz.
 */
export async function ensureNativeQueueRestored(): Promise<void> {
  let nativeQueueLength = 0;
  try {
    const queue = await TrackPlayer.getQueue();
    nativeQueueLength = queue.length;
  } catch {
    // Köprü ölü: geri yükleme zaten başarısız olur.
    return;
  }
  if (nativeQueueLength > 0) return;

  const snapshot = await getQueueSnapshot().catch(() => null);
  if (!snapshot || snapshot.queue.length === 0) return;

  restoreQueuePromise = null;
  try {
    await restoreQueueIfNeeded();
  } catch {
    // Geri yükleme başarısızsa bir sonraki ön plan denemesinde tekrar denenir.
  }
}

/**
 * Köprü kaybı ("player_not_initialized") sonrası ZORUNLU onarım.
 *
 * `ensurePlayerReady` yalnızca "oynatıcı ayakta mı" diye bakar; burada ise
 * çağıran taraf köprünün koptuğunu bildiği için bayraklar koşulsuz sıfırlanır
 * ve yeniden kurulum denenir. Ardından kuyruk anlık görüntüden geri yüklenir,
 * böylece kullanıcı "oynat"a tekrar basmak zorunda kalmaz.
 */
export async function recoverPlayerAfterBridgeLoss(): Promise<boolean> {
  isPlayerInitialized = false;
  isPlayerInitializing = false;
  restoreQueuePromise = null;
  try {
    recordEvent('player-recover', 'bridge-loss');
  } catch {
    // Tanılama asla oynatma akışını etkilemez.
  }

  const ready = await setupTrackPlayerIfNeeded();
  if (!ready) return false;

  try {
    await restoreQueueIfNeeded();
  } catch {
    // Kuyruk geri yüklenemese de oynatıcı artık kullanılabilir.
  }
  return true;
}

registerPlayerRepairHandler(recoverPlayerAfterBridgeLoss);
