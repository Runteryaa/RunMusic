import { AppState } from 'react-native';
import TrackPlayer, { Event, State } from 'react-native-track-player';
import { saveLastPlayback, updateQueueSnapshotActiveIndex } from './services/playbackStorage';
import { restoreQueueIfNeeded, ensurePlayerReady } from './services/playerBootstrap';
import {
  recordTrackToHistory,
  skipToPreviousTrack,
  getIsNavigatingHistory,
  getIsMutatingQueue,
  handlePlaybackError,
  clearSessionFailedTracks,
  recordAttemptedTrack,
  resolveTrackId,
  trackKey,
  markUpNextConsumed,
  acceptTrackEvent,
  replenishUpcomingQueueIfNeeded,
} from './services/queueController';
import { cleanYouTubeTitle, cleanDisplayTitle } from './services/lyricsService';
import { prefetchLyricsForTrack } from './services/lyricsPrefetch';
import { t } from './services/i18n';
import { useStore } from './store/useStore';
import { useThemeStore } from './store/useThemeStore';
import { useRemoteConnectStore } from './store/useRemoteConnectStore';
import { useOptimisticPlayerStore } from './store/useOptimisticPlayerStore';
import { remoteSyncManager } from './services/remote/remoteSyncManager';
import { syncReplayGainForTrack } from './services/audioEffectsService';
import { ensureActiveTrackArtwork } from './services/activeTrackArtwork';
import { resolveDisplayMetadata } from './services/displayMetadata';

let MusicWidgetModule: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MusicWidgetModule = require('../modules/music-widget/src/MusicWidgetModule').default;
} catch {
  // Ignored
}

const persistCurrentPlaybackOnPause = async () => {
  try {
    const activeTrack = await TrackPlayer.getActiveTrack();
    const activeIndex = await TrackPlayer.getActiveTrackIndex();
    const { position } = await TrackPlayer.getProgress();
    if (activeTrack && typeof activeIndex === 'number') {
      const trackId = String(activeTrack.id ?? activeTrack.url ?? '');
      await saveLastPlayback(
        {
          trackId,
          trackIndex: activeIndex,
          position: position > 0 ? position : 0,
          track: {
            id: trackId,
            url: String(activeTrack.url ?? ''),
            title: activeTrack.title,
            artist: activeTrack.artist,
            artwork: typeof activeTrack.artwork === 'string' ? activeTrack.artwork : undefined,
          },
        },
        true
      );
      await updateQueueSnapshotActiveIndex(activeIndex, position > 0 ? position : 0);
    }
  } catch {
    // ignore
  }
};

export default async function playbackService() {
  // Arka planda başlatıldığında (ör. widget veya medya düğmesi) oynatıcının ve kuyruğun hazır olduğundan emin ol
  restoreQueueIfNeeded().catch(() => {});

  TrackPlayer.addEventListener(Event.RemotePlay, async () => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      useRemoteConnectStore.getState().setOptimisticIsPlaying(true);
      TrackPlayer.play().catch(() => {});
      remoteSyncManager.sendPlay();
      return;
    }
    try {
      // Native oynatıcı yok edilmişse (Android bağlı servisi geri kazandığında)
      // bildirimden gelen "oynat" da sessizce başarısız oluyordu.
      await ensurePlayerReady();
      await restoreQueueIfNeeded();
      await TrackPlayer.play();
    } catch (e) {
      console.warn('RemotePlay error in service:', e);
      const activeTrack = await TrackPlayer.getActiveTrack();
      const activeIndex = await TrackPlayer.getActiveTrackIndex();
      await handlePlaybackError(e, activeTrack, activeIndex);
    }
  });
  TrackPlayer.addEventListener(Event.RemotePause, async () => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      useRemoteConnectStore.getState().setOptimisticIsPlaying(false);
      TrackPlayer.pause().catch(() => {});
      remoteSyncManager.sendPause();
      return;
    }
    try {
      await TrackPlayer.pause();
      await persistCurrentPlaybackOnPause();
    } catch (e) {
      console.warn('RemotePause error in service:', e);
    }
  });
  TrackPlayer.addEventListener(Event.RemoteNext, async () => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      remoteSyncManager.sendSkipToNext();
      return;
    }
    try {
      await restoreQueueIfNeeded();
      await TrackPlayer.skipToNext();
      await TrackPlayer.play();
    } catch (e) {
      console.warn('RemoteNext error in service:', e);
      const activeTrack = await TrackPlayer.getActiveTrack();
      const activeIndex = await TrackPlayer.getActiveTrackIndex();
      await handlePlaybackError(e, activeTrack, activeIndex);
    }
  });
  TrackPlayer.addEventListener(Event.PlaybackError, async (event) => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      return;
    }
    console.warn('[playbackService] PlaybackError event received:', event);
    const activeTrack = await TrackPlayer.getActiveTrack();
    const activeIndex = await TrackPlayer.getActiveTrackIndex();
    await handlePlaybackError(event, activeTrack, activeIndex);
  });
  TrackPlayer.addEventListener(Event.RemotePrevious, async () => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      remoteSyncManager.sendSkipToPrevious();
      return;
    }
    try {
      await restoreQueueIfNeeded();
      await skipToPreviousTrack();
    } catch (e) {
      console.warn('RemotePrevious error in service:', e);
    }
  });
  TrackPlayer.addEventListener(Event.RemoteSeek, async (event) => {
    if (useRemoteConnectStore.getState().isRemoteConnected()) {
      if (typeof event.position === 'number') {
        remoteSyncManager.sendSeek(event.position);
        try {
          await TrackPlayer.seekTo(event.position);
        } catch {
          // ignore
        }
      }
      return;
    }
    try {
      if (typeof event.position === 'number') {
        await TrackPlayer.seekTo(event.position);
      }
    } catch (e) {
      console.warn('RemoteSeek error in service:', e);
    }
  });

  // Parça değiştiğinde (otomatik geçiş, next/prev, remote vb.) konumu ve aktif indeksi anında kaydet.
  // Bu sayede uygulama kapatılıp açıldığında karışık (shuffled) veya düz kuyruk kaldığı yerden devam eder.
  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, async (event) => {
    if (
      useRemoteConnectStore.getState().isRemoteConnected() ||
      String(event.track?.id ?? '').startsWith('remote_')
    ) {
      return; // Uzak bağlantı gölge parçası yerel geçmişe veya son çalınanlara kaydedilmez
    }
    if (getIsMutatingQueue()) {
      return; // Kuyruk operasyonları (taşıma, ekleme, silme) sırasındaki sahte geçişleri yoksay
    }
    try {
      if (event.track && typeof event.index === 'number') {
        const realActive = await TrackPlayer.getActiveTrack().catch(() => null);
        if (realActive) {
          const realKey = trackKey(realActive);
          const eventKey = trackKey(event.track);
          if (realKey && eventKey && realKey !== eventKey) {
            // Native katmanda sıra kayması nedeniyle gelen sahte olay; gerçek çalan parça değişmedi!
            return;
          }
        }
        if (event.lastTrack && !getIsNavigatingHistory()) {
          const lastKey = trackKey(event.lastTrack);
          const currentKey = trackKey(event.track);
          if (lastKey && currentKey && lastKey !== currentKey) {
            recordTrackToHistory(event.lastTrack);
          }
        }
        markUpNextConsumed(event.track);
        clearSessionFailedTracks();
        recordAttemptedTrack(event.track, event.index);
        replenishUpcomingQueueIfNeeded().catch(() => {});
        // Parça değişiminde ReplayGain etiketlerini oku ve kazancı uygula.
        // Hata durumunda çalma akışını etkilememesi için ateşle-ve-unut.
        syncReplayGainForTrack(event.track).catch(() => {});
        const rawId = String(event.track.id ?? '').trim();
        const rawUrl = String(event.track.url ?? '').trim();
        const allAssets = useStore.getState().allAssets;
        const canonicalId = resolveTrackId(event.track, allAssets);
        const metadataMap = useStore.getState().metadataMap;
        const artworkMap = useStore.getState().artworkMap;

        const meta =
          (canonicalId && metadataMap[canonicalId]) ||
          (rawId && metadataMap[rawId]) ||
          (rawUrl && metadataMap[rawUrl]) ||
          undefined;

        const art =
          meta?.artwork ||
          (canonicalId && artworkMap[canonicalId]) ||
          (rawId && artworkMap[rawId]) ||
          (rawUrl && artworkMap[rawUrl]) ||
          (typeof event.track.artwork === 'string' ? event.track.artwork : null);

        const unknownArtist = t('common.unknown_artist');
        const rawArtist = meta?.artist || event.track.artist || '';
        const cleanArt =
          rawArtist && rawArtist !== 'Local Audio' && rawArtist !== 'Bilinmeyen Sanatçı' && rawArtist !== 'Unknown Artist'
            ? cleanYouTubeTitle(rawArtist)
            : unknownArtist;

        const rawTitle = meta?.title || event.track.title || '';
        const cleanTit =
          cleanDisplayTitle(rawTitle, cleanArt !== unknownArtist ? cleanArt : undefined) ||
          rawTitle ||
          t('common.unknown_track');

        const trackId = canonicalId || rawId || rawUrl;
        const realDuration = event.track.duration && event.track.duration > 0 ? event.track.duration : (meta?.duration || 0);

        if (realDuration > 0) {
          // Mevcut meta veriyi KORU: yalnızca duration ile değiştirmek başlık,
          // sanatçı ve kapak yolunu siliyordu (kapakların kaybolmasının bir
          // nedeni de buydu).
          const store = useStore.getState();
          const existingMeta = store.metadataMap[trackId];
          store.setTrackMetadata(trackId, { ...(existingMeta || {}), duration: realDuration });
          if (rawUrl && rawUrl !== trackId) {
            const existingUrlMeta = store.metadataMap[rawUrl];
            store.setTrackMetadata(rawUrl, { ...(existingUrlMeta || {}), duration: realDuration });
          }
          const currentLib = useStore.getState().library;
          const libAsset = currentLib.find((a) => a.id === trackId || a.uri === rawUrl);
          if (libAsset && (!libAsset.duration || libAsset.duration <= 0)) {
            libAsset.duration = realDuration;
            useStore.getState().setLibrary([...currentLib]);
          }
        }
        const summary = {
          id: trackId,
          title: cleanTit,
          artist: cleanArt,
          duration: realDuration,
          hasArtwork: !!art,
        };
        // Gecikmiş olaylar: kullanıcı başka bir parçayı seçtiyse eski parçanın
        // meta verisi iyimser katmana yazılmaz (aksi halde ekranda yanlış
        // başlık/sanatçı/kapak görünür). Seçim doğrulandığında yazılır.
        const isLatestSelection = acceptTrackEvent([trackId, rawId, rawUrl]);
        if (isLatestSelection) {
          useOptimisticPlayerStore.getState().setOptimisticTrack(summary, art);
          /*
           * Sözleri önden yükle: kullanıcı söz ekranını açtığında hazır olsun.
           * Aksi halde arama ancak ekran açılınca başlıyor ve sonuç birkaç
           * saniye (yavaş bağlantıda daha uzun) gecikiyordu.
           *
           * Ağ/pil/veri koruması `prefetchLyricsForTrack` içinde: yalnızca
           * uygulama öndeyken, otomatik arama açıksa ve kayıt yoksa/zayıfsa.
           */
          prefetchLyricsForTrack({
            id: trackId,
            url: rawUrl,
            title: cleanTit,
            artist: cleanArt !== unknownArtist ? cleanArt : '',
            rawTitle,
            duration: realDuration,
          });
        }
        if (
          isLatestSelection &&
          art &&
          AppState.currentState === 'active' &&
          useStore.getState().preferences.dynamicColorFromArtwork
        ) {
          useThemeStore.getState().updateThemeFromArtwork(art);
        }

        // Native bildirim ve kilit ekranını temizlenmiş meta verilerle senkronize et
        if (
          cleanTit !== event.track.title ||
          cleanArt !== event.track.artist ||
          (art && art !== event.track.artwork)
        ) {
          TrackPlayer.updateMetadataForTrack(event.index, {
            title: cleanTit,
            artist: cleanArt,
            artwork: art || undefined,
          }).catch(() => {});
        }

        // The queue itself no longer carries artwork for every queued track.
        // Resolve the cover for the newly active track only, even while the app
        // is backgrounded, so the notification/lock screen keeps its artwork.
        if (!art) {
          ensureActiveTrackArtwork(event.track, event.index).catch(() => {});
        }

        await saveLastPlayback(
          {
            trackId,
            trackIndex: event.index,
            position: 0,
            track: {
              id: trackId,
              url: String(event.track.url ?? ''),
              title: event.track.title,
              artist: event.track.artist,
              artwork: typeof event.track.artwork === 'string' ? event.track.artwork : undefined,
            },
          },
          false
        );
        updateQueueSnapshotActiveIndex(event.index, 0).catch(() => {});

        if (MusicWidgetModule && MusicWidgetModule.updateWidget) {
          const isPlaying = (await TrackPlayer.getPlaybackState()).state === State.Playing;
          const theme = useThemeStore.getState().theme;
          /*
           * Widget, oynatıcı ekranıyla aynı ismi göstersin: düzenlenmiş
           * başlık/sanatçı `metadataMap`'te durur, kuyruk kaydında ise ham
           * (dosya adından gelen) değer vardır. Burada çözümlenmiş meta
           * kullanılıyor.
           */
          const displayMeta = resolveDisplayMetadata(event.track, { metadataMap, artworkMap });
          MusicWidgetModule.updateWidget(
            displayMeta.title,
            displayMeta.artist,
            displayMeta.artwork,
            isPlaying,
            theme.primary || '#212121'
          );
        }
      }
    } catch (e) {
      console.warn('PlaybackActiveTrackChanged listener error in service:', e);
    }
  });

  // Çalma durumu değiştiğinde (play/pause/error)
  TrackPlayer.addEventListener(Event.PlaybackState, async (event) => {
    if (event.state === State.Playing) {
      clearSessionFailedTracks();
    }
    if (event.state === State.Error) {
      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        return;
      }
      console.warn('[playbackService] PlaybackState is Error:', event);
      const activeTrack = await TrackPlayer.getActiveTrack().catch(() => null);
      const activeIndex = await TrackPlayer.getActiveTrackIndex().catch(() => null);
      await handlePlaybackError(event, activeTrack, typeof activeIndex === 'number' ? activeIndex : undefined);
    }
    if (MusicWidgetModule && MusicWidgetModule.updateWidget) {
      try {
        const active = await TrackPlayer.getActiveTrack();
        const isPlaying = event.state === State.Playing;
        const theme = useThemeStore.getState().theme;
        // Oynatıcı ekranıyla aynı (düzenlenmiş) isim: `metadataMap` öncelikli.
        const displayMeta = resolveDisplayMetadata(active);
        MusicWidgetModule.updateWidget(
          displayMeta.title,
          displayMeta.artist,
          displayMeta.artwork,
          isPlaying,
          theme.primary || '#212121'
        );
      } catch {
        // ignore
      }
    }
  });

  if (MusicWidgetModule && MusicWidgetModule.addListener) {
    MusicWidgetModule.addListener('onWidgetAction', async (event: { action: string }) => {
      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        if (event.action === 'play_pause') {
          const isPlaying = useRemoteConnectStore.getState().remoteState.isPlaying;
          if (isPlaying) {
            remoteSyncManager.sendPause();
          } else {
            remoteSyncManager.sendPlay();
          }
        } else if (event.action === 'next') {
          remoteSyncManager.sendSkipToNext();
        } else if (event.action === 'prev') {
          remoteSyncManager.sendSkipToPrevious();
        }
        return;
      }
      try {
        await ensurePlayerReady();
        await restoreQueueIfNeeded();
        if (event.action === 'play_pause') {
          const state = await TrackPlayer.getPlaybackState();
          if (state.state === State.Playing) {
            await TrackPlayer.pause();
            await persistCurrentPlaybackOnPause();
          } else {
            await TrackPlayer.play();
          }
        } else if (event.action === 'next') {
          await TrackPlayer.skipToNext();
          await TrackPlayer.play();
        } else if (event.action === 'prev') {
          await skipToPreviousTrack();
        }
      } catch (e) {
        console.warn('Widget action error in service:', e);
      }
    });
  }

  // `Event.RemoteStop` bilinçli olarak dinlenmiyor.
  //
  // Eskiden burada `TrackPlayer.reset()` çağrılıyordu; bu, kuyruğu ve konumu
  // tamamen sildiği için müziği geri döndürülemez şekilde durduruyordu.
  // Durdurma yeteneği (`Capability.Stop`) kaldırıldı, ancak bazı OEM'ler veya
  // harici cihazlar (Bluetooth, araç ünitesi) yine de stop gönderebilir.
  // Böyle bir sinyal gelirse çalmaya devam etmek, müziği öldürmekten iyidir.
}
