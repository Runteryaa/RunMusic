import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  StyleSheet,
  Text,
  View,
  ActivityIndicator,
  Alert,
  RefreshControl,
  TextInput,
  Modal,
  Pressable,
  BackHandler,
  ScrollView,
} from 'react-native';
import { TouchableOpacity } from '../components/ui/TouchableOpacity';
import { FlashList } from '@shopify/flash-list';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as FileSystem from 'expo-file-system';
import TrackPlayer, { useActiveTrack } from 'react-native-track-player';
import { Swipeable } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useStore } from '../store/useStore';
import { useDownloadStore } from '../store/useDownloadStore';
import { usePlayerUIStore } from '../store/usePlayerUIStore';
import { useThemeStore } from '../store/useThemeStore';
import { useRemoteConnectStore } from '../store/useRemoteConnectStore';
import { useOptimisticPlayerStore } from '../store/useOptimisticPlayerStore';
import { useActivePlayer } from '../hooks/useActivePlayer';
import { useComponentDiagnostics } from '../hooks/useComponentDiagnostics';
import { remoteSyncManager } from '../services/remote/remoteSyncManager';
import type { RemoteTrackSummary } from '../services/remote/remoteTypes';
import { TrackArtwork } from '../components/TrackArtwork';
import { EditTrackModal, EditTrackTarget } from '../components/EditTrackModal';
import { AddToPlaylistModal } from '../components/AddToPlaylistModal';
import { mostRecentPlaylist } from '../services/playlists';
import { AdBanner } from '../components/AdBanner';
import { LyricsMatchesPanel } from '../components/LyricsMatchesPanel';
import { getBatchMetadataAsync, getArtworkAsync } from '../../modules/audio-artwork/src';
import {
  buildQueueTrack as buildPlayableQueueTrack,
  getTrackDisplayInfo as resolveTrackDisplayInfo,
} from '../services/trackDisplay';
import {
  addToQueue,
  beginPlayRequest,
  handlePlaybackError,
  isPlayRequestCurrent,
  playNext,
  playQueueTrack,
  startPlaybackFromLibrary,
  type QueueTrack,
} from '../services/queueController';
import { compareAddedDate, type SortOption } from '../services/librarySort';
import { normalizeSearchText } from '../services/searchUtils';
import { artistNamesFromRow, normalizeArtistKey } from '../services/artistMatch';
import { useTranslation } from '../services/i18n';
import { searchLyricsCache, type LyricsSearchHit } from '../services/lyricsSearch';
import {
  addRecentSearch,
  clearRecentSearches,
  loadRecentSearches,
} from '../services/recentSearches';
import { getCachedLibrary, saveCachedLibrary } from '../services/libraryStorage';
import {
  mergeCompletedDownloadsIntoAssets,
  syncCompletedDownloadsWithLibrary,
} from '../services/downloadManager';

interface SortItem {
  id: SortOption;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}


const TRACK_INFO_CACHE = new Map<
  string,
  { title: string; artist: string; sortKey: string; searchTarget: string }
>();
const MAX_TRACK_INFO_CACHE = 3000;

/** Kitaplık listesindeki tek satır: parça + bir kez hesaplanmış görünen bilgiler. */
interface LibraryListItem {
  asset: MediaLibrary.Asset;
  cacheKey: string;
  info: { title: string; artist: string };
  sortKey: string;
  searchTarget: string;
}

/**
 * Bir satırın normalize edilmiş arama hedefini döndürür.
 *
 * Hedef ilk aramada hesaplanıp bilgi önbelleğine yazılır; sonraki aramalar
 * anında çalışır. Önbellek yazımı render sırasında yeni nesne üretmediği için
 * memoize edilmiş listeler geçersizleşmez.
 */
function resolveSearchTarget(item: LibraryListItem): string {
  if (item.searchTarget) return item.searchTarget;
  const cached = TRACK_INFO_CACHE.get(item.cacheKey);
  if (cached?.searchTarget) return cached.searchTarget;
  const target = normalizeSearchText(
    `${item.info.title} ${item.info.artist} ${item.asset.filename}`
  );
  if (cached) cached.searchTarget = target;
  return target;
}

export default function LibraryScreen() {
  useComponentDiagnostics('LibraryScreen');
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const theme = useThemeStore((s) => s.theme);
  const library = useStore((s) => s.library);
  const setLibrary = useStore((s) => s.setLibrary);
  const isScanning = useStore((s) => s.isScanning);
  const setIsScanning = useStore((s) => s.setIsScanning);
  const settings = useStore((s) => s.settings);
  const hideTrack = useStore((s) => s.hideTrack);
  const artworkMap = useStore((s) => s.artworkMap);
  const lyricsCache = useStore((s) => s.lyricsCache);
  const metadataMap = useStore((s) => s.metadataMap);
  const setBatchTrackMetadata = useStore((s) => s.setBatchTrackMetadata);
  const isShuffle = useStore((s) => s.isShuffle);
  const isSmartShuffle = useStore((s) => s.isSmartShuffle);
  const preferences = useStore((s) => s.preferences);
  const updatePreferences = useStore((s) => s.updatePreferences);
  const toggleDevMode = useStore((s) => s.toggleDevMode);
  const playlists = useStore((s) => s.playlists);
  const addTracksToPlaylist = useStore((s) => s.addTracksToPlaylist);

  const openFullscreenPlayer = usePlayerUIStore((s) => s.openFullscreenPlayer);
  const activeTrack = useActiveTrack();
  const isRemoteConnected = useRemoteConnectStore((s) => s.isRemoteConnected());
  const connectedDeviceName = useRemoteConnectStore((s) => s.connectedDeviceName);
  const remoteLibrary = useRemoteConnectStore((s) => s.remoteLibrary);
  const isRemoteLibraryLoading = useRemoteConnectStore((s) => s.isRemoteLibraryLoading);
  const activeTransport = remoteSyncManager.getActiveClientTransport();
  const player = useActivePlayer();

  const isShowingRemoteLibrary = isRemoteConnected && (activeTransport === 'wifi' || activeTransport === 'internet');

  const [statusMessage, setStatusMessage] = useState<string>('');
  const [hasScannedOnce, setHasScannedOnce] = useState(library.length > 0);

  const sortOptions: SortItem[] = useMemo(
    () => [
      { id: 'name_asc', label: t('sort.name_asc'), icon: 'text' },
      { id: 'name_desc', label: t('sort.name_desc'), icon: 'text' },
      { id: 'duration_asc', label: t('sort.duration_asc'), icon: 'time-outline' },
      { id: 'duration_desc', label: t('sort.duration_desc'), icon: 'time' },
      { id: 'date_desc', label: t('sort.date_desc'), icon: 'calendar' },
      { id: 'date_asc', label: t('sort.date_asc'), icon: 'calendar-outline' },
    ],
    [t]
  );

  // Search state
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  /** Son aramalar (en fazla 8) — ayrı AsyncStorage anahtarında tutulur. */
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  // Sort state (defaults to name_asc)
  // Sıralama tercihi kalıcıdır (Ayarlar'da da değiştirilebilir); yerel state yok.
  const sortOption = preferences.defaultSortOption;
  const [isSortModalOpen, setIsSortModalOpen] = useState(false);

  // Track action menu state
  const [selectedTrackForMenu, setSelectedTrackForMenu] = useState<MediaLibrary.Asset | null>(null);
  const [trackToEdit, setTrackToEdit] = useState<EditTrackTarget | null>(null);
  /** "Çalma listesine ekle" sayfası için seçilen parça. */
  const [playlistTarget, setPlaylistTarget] = useState<MediaLibrary.Asset | null>(null);
  /** Çoklu seçimden "çalma listesine ekle" için toplanan parça kimlikleri. */
  const [bulkPlaylistIds, setBulkPlaylistIds] = useState<string[] | null>(null);

  // Çoklu seçim: uzun basışla açılır, satıra dokunmak seçimi değiştirir.
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Added to queue toast indicator
  const [queueToast, setQueueToast] = useState<string | null>(null);
  const toastTimeoutRef = useRef<any>(null);

  const showToast = (message: string) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setQueueToast(message);
    toastTimeoutRef.current = setTimeout(() => {
      setQueueToast(null);
    }, 2200);
  };

  const getTrackDisplayInfo = useCallback(
    (asset: MediaLibrary.Asset) => resolveTrackDisplayInfo(asset, metadataMap),
    [metadataMap]
  );

  /** Bir medya öğesini kuyruk parçasına dönüştürür (kuyruk işlemleri için ortak). */
  const buildQueueTrack = useCallback(
    (asset: MediaLibrary.Asset): QueueTrack =>
      buildPlayableQueueTrack(asset, metadataMap, artworkMap),
    [metadataMap, artworkMap]
  );

  const handleHideTrack = async (asset: MediaLibrary.Asset) => {
    setSelectedTrackForMenu(null);
    try {
      const currentActive = await TrackPlayer.getActiveTrack();
      if (currentActive && (currentActive.id === asset.id || currentActive.url === asset.uri)) {
        try {
          await TrackPlayer.skipToNext();
        } catch {
          await TrackPlayer.pause();
        }
      }
      const queue = await TrackPlayer.getQueue();
      const trackIdx = queue.findIndex((t) => t.id === asset.id || t.url === asset.uri);
      if (trackIdx !== -1) {
        await TrackPlayer.remove(trackIdx);
      }
    } catch (e) {
      console.warn('TrackPlayer update on hide failed', e);
    }
    hideTrack(asset.id);
  };

  const handleDeleteTrack = async (asset: MediaLibrary.Asset) => {
    setSelectedTrackForMenu(null);
    Alert.alert(
      t('library.delete_confirm_title'),
      t('library.delete_confirm_msg'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              const success = await MediaLibrary.deleteAssetsAsync([asset.id]);
              if (success) {
                const updatedLibrary = useStore.getState().library.filter(a => a.id !== asset.id);
                useStore.getState().setLibrary(updatedLibrary);
                saveCachedLibrary(updatedLibrary).catch(() => {});
                
                try {
                  const currentActive = await TrackPlayer.getActiveTrack();
                  if (currentActive && (currentActive.id === asset.id || currentActive.url === asset.uri)) {
                    try {
                      await TrackPlayer.skipToNext();
                    } catch {
                      await TrackPlayer.pause();
                    }
                  }
                  const queue = await TrackPlayer.getQueue();
                  const trackIdx = queue.findIndex((t) => t.id === asset.id || t.url === asset.uri);
                  if (trackIdx !== -1) {
                    await TrackPlayer.remove(trackIdx);
                  }
                } catch (e) {
                  console.warn('TrackPlayer update on delete failed', e);
                }
                showToast(t('library.delete_success'));
              } else {
                Alert.alert(t('common.error'), t('library.delete_error_permission'));
              }
            } catch (e) {
              console.error('Failed to delete asset', e);
              Alert.alert(t('common.error'), t('library.delete_error_generic'));
            }
          },
        },
      ]
    );
  };

  /** Seçim modunu açar; ilk parça seçili gelir. */
  const startSelection = (asset: MediaLibrary.Asset) => {
    setIsSelectionMode(true);
    setSelectedIds([asset.id]);
  };

  const exitSelection = () => {
    setIsSelectionMode(false);
    setSelectedIds([]);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  };

  const selectAllDisplayed = () => {
    setSelectedIds(displayedList.map((item) => item.asset.id));
  };

  /**
   * Seçili parçaları kuyruğa ekler. Tek tek `handleAddToQueue` çağırmak her
   * parça için ayrı toast açardı; bu yüzden tek bir toplu işlem yapılır.
   */
  const handleBulkAddToQueue = (position: 'end' | 'next') => {
    if (selectedAssets.length === 0) return;
    const isRemote = useRemoteConnectStore.getState().isRemoteConnected();
    try {
      for (const asset of selectedAssets) {
        const track = buildQueueTrack(asset);
        if (isRemote) {
          remoteSyncManager.sendClientCommand({
            type: 'COMMAND_QUEUE_ADD',
            trackId: asset.id,
            title: track.title,
            artist: track.artist || undefined,
            position: position === 'next' ? 'next' : 'end',
          });
        } else if (position === 'next') {
          playNext(track);
        } else {
          addToQueue(track);
        }
      }
      showToast(
        `${selectedAssets.length} ${t(
          position === 'next' ? 'library.play_next_added' : 'library.added_to_queue'
        )}`
      );
      exitSelection();
    } catch (e) {
      console.warn('Bulk queue action failed', e);
    }
  };

  /** Seçili parçaları kütüphaneden gizler (dosya silinmez). */
  const handleBulkHide = async () => {
    if (selectedAssets.length === 0) return;
    try {
      const active = await TrackPlayer.getActiveTrack();
      const queue = await TrackPlayer.getQueue();
      for (const asset of selectedAssets) {
        if (active && (active.id === asset.id || active.url === asset.uri)) {
          try {
            await TrackPlayer.skipToNext();
          } catch {
            await TrackPlayer.pause();
          }
        }
        const trackIdx = queue.findIndex((t) => t.id === asset.id || t.url === asset.uri);
        if (trackIdx !== -1) {
          await TrackPlayer.remove(trackIdx).catch(() => {});
        }
        hideTrack(asset.id);
      }
      saveCachedLibrary(useStore.getState().library).catch(() => {});
      showToast(t('library.selected_count', { count: selectedAssets.length }));
      exitSelection();
    } catch (e) {
      console.warn('Bulk hide failed', e);
    }
  };

  /** Seçili parçaları cihazdan kalıcı olarak siler (onaylı). */
  const handleBulkDelete = () => {
    if (selectedAssets.length === 0) return;
    const count = selectedAssets.length;
    Alert.alert(
      t('library.delete_selected_title'),
      t('library.delete_selected_msg', { count }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            const ids = selectedAssets.map((asset) => asset.id);
            try {
              const success = await MediaLibrary.deleteAssetsAsync(ids);
              if (!success) {
                Alert.alert(t('common.error'), t('library.delete_error_permission'));
                return;
              }
              const idSet = new Set(ids);
              const uriSet = new Set(selectedAssets.map((asset) => asset.uri));
              const updatedLibrary = useStore
                .getState()
                .library.filter((asset) => !idSet.has(asset.id));
              useStore.getState().setLibrary(updatedLibrary);
              saveCachedLibrary(updatedLibrary).catch(() => {});

              try {
                const active = await TrackPlayer.getActiveTrack();
                if (active && (idSet.has(active.id || '') || uriSet.has(active.url || ''))) {
                  try {
                    await TrackPlayer.skipToNext();
                  } catch {
                    await TrackPlayer.pause();
                  }
                }
                const queue = await TrackPlayer.getQueue();
                // Sondan başa doğru sil ki indeksler kaymasın.
                for (let i = queue.length - 1; i >= 0; i--) {
                  const entry = queue[i];
                  if (idSet.has(entry.id || '') || uriSet.has(entry.url || '')) {
                    await TrackPlayer.remove(i).catch(() => {});
                  }
                }
              } catch (e) {
                console.warn('TrackPlayer update on bulk delete failed', e);
              }

              showToast(t('library.delete_selected_success', { count }));
              exitSelection();
            } catch (e) {
              console.error('Failed to delete selected assets', e);
              Alert.alert(t('common.error'), t('library.delete_error_generic'));
            }
          },
        },
      ]
    );
  };

  // Arama açıldığında son aramaları yükle.
  useEffect(() => {
    if (!isSearchOpen) return;
    let cancelled = false;
    loadRecentSearches().then((items) => {
      if (!cancelled) setRecentSearches(items);
    });
    return () => {
      cancelled = true;
    };
  }, [isSearchOpen]);

  const commitSearch = useCallback((value: string) => {
    addRecentSearch(value, recentSearches)
      .then((items) => setRecentSearches(items))
      .catch(() => {});
  }, [recentSearches]);

  const clearSearchHistory = () => {
    clearRecentSearches().catch(() => {});
    setRecentSearches([]);
  };

  const openLyricsHit = (hit: LyricsSearchHit) => {
    const asset = library.find((item) => item.id === hit.track.id);
    commitSearch(searchQuery);
    if (asset) {
      closeSearch();
      playTrack(asset);
    }
  };

  const scanMedia = useCallback(async () => {
    const scanStartedAt = Date.now();
    setIsScanning(true);
    setStatusMessage(t('library.permissions_checking'));
    try {
      let permission = await MediaLibrary.getPermissionsAsync(false, ['audio']);
      if (!permission.granted && permission.status !== 'granted') {
        permission = await MediaLibrary.requestPermissionsAsync(false, ['audio']);
      }

      if (!permission.granted && permission.status !== 'granted') {
        Alert.alert(
          t('common.permission_needed'),
          t('library.permissions_desc')
        );
        setStatusMessage(t('library.permissions_denied'));
        setIsScanning(false);
        return;
      }

      // İndirmeleri önceden hızlıca senkronize et (böylece indirilmiş şarkılar 0ms anında hazır olur)
      syncCompletedDownloadsWithLibrary().catch(() => {});

      setStatusMessage(t('library.scanning'));
      let hasNextPage = true;
      let after: string | undefined = undefined;
      const allAudio: MediaLibrary.Asset[] = [];

      while (hasNextPage) {
        const result = await MediaLibrary.getAssetsAsync({
          mediaType: [MediaLibrary.MediaType.audio],
          first: 500,
          after,
        });

        if (result.assets && result.assets.length > 0) {
          allAudio.push(...result.assets);
        }
        hasNextPage = result.hasNextPage;
        after = result.endCursor;
      }

      // Filter local array
      const validAudio: MediaLibrary.Asset[] = [];
      const downloadTasks = useDownloadStore.getState().tasks;
      const downloadedAssetIds = new Set(downloadTasks.map((t) => t.mediaLibraryAssetId).filter(Boolean));
      const downloadedUris = new Set(downloadTasks.map((t) => t.localFileUri).filter(Boolean));
      const hasSizeFilter =
        (settings.minSizeMB != null && settings.minSizeMB > 0) ||
        (settings.maxSizeMB != null && settings.maxSizeMB > 0);

      for (let i = 0; i < allAudio.length; i++) {
        const asset = allAudio[i];

        // İndirilen parçaların süre veya boyut filtreleri yüzünden kaybolmasını engelle
        const isDownloaded = downloadedAssetIds.has(asset.id) || downloadedUris.has(asset.uri);

        if (!isDownloaded) {
          if (settings.minLengthSec != null && settings.minLengthSec > 0) {
            if (asset.duration == null || asset.duration < settings.minLengthSec) continue;
          }
          if (settings.maxLengthSec != null && settings.maxLengthSec > 0) {
            if (asset.duration != null && asset.duration > settings.maxLengthSec) continue;
          }

          if (hasSizeFilter) {
            try {
              const fileInfo = await FileSystem.getInfoAsync(asset.uri);
              if (fileInfo.exists && !fileInfo.isDirectory && typeof fileInfo.size === 'number') {
                const sizeMB = fileInfo.size / (1024 * 1024);
                if (settings.minSizeMB != null && settings.minSizeMB > 0 && sizeMB < settings.minSizeMB)
                  continue;
                if (settings.maxSizeMB != null && settings.maxSizeMB > 0 && sizeMB > settings.maxSizeMB)
                  continue;
              }
            } catch {
              // Keep asset if size inspection fails
            }
          }
        }

        validAudio.push(asset);
      }

      const validAudioIds = new Set(validAudio.map((a) => a.id));
      const validAudioUris = new Set(validAudio.map((a) => a.uri));

      // Kütüphaneye eklenmiş yerel indirmeleri (useDownloadStore) PARALEL olarak tara ve dahil et
      const completedTasks = downloadTasks.filter((t) => t.status === 'completed' && t.localFileUri);
      const tasksToCheck = completedTasks.filter((task) => {
        const taskAssetId = task.mediaLibraryAssetId || `local_${task.id}`;
        return (
          !validAudioIds.has(taskAssetId) &&
          (!task.mediaLibraryAssetId || !validAudioIds.has(task.mediaLibraryAssetId)) &&
          !validAudioUris.has(task.localFileUri!)
        );
      });

      const metaBatchToSet: Record<string, any> = {};

      if (tasksToCheck.length > 0) {
        const checkedTasks = await Promise.all(
          tasksToCheck.map(async (task) => {
            try {
              const fileInfo = await FileSystem.getInfoAsync(task.localFileUri!);
              if (!fileInfo.exists) return null;
              const taskAssetId = task.mediaLibraryAssetId || `local_${task.id}`;
              const downloadedAsset: MediaLibrary.Asset = {
                id: taskAssetId,
                filename: task.fileName || `${task.title || 'audio'}.mp3`,
                uri: task.localFileUri!,
                mediaType: 'audio' as any,
                width: 0,
                height: 0,
                creationTime: task.createdAt || Date.now(),
                modificationTime: task.completedAt || Date.now(),
                duration: task.duration || 0,
              };
              return { asset: downloadedAsset, task };
            } catch {
              return null;
            }
          })
        );

        for (const item of checkedTasks) {
          if (!item) continue;
          validAudio.unshift(item.asset);
          validAudioIds.add(item.asset.id);
          validAudioUris.add(item.asset.uri);

          if (item.task.title || item.task.artist || item.task.artwork) {
            const metaPayload = {
              title: item.task.title,
              artist: item.task.artist,
              artwork: item.task.artwork,
              duration: item.task.duration,
            };
            const ids = [item.asset.id, item.task.localFileUri!, item.task.id, `local_${item.task.id}`];
            if (item.task.mediaLibraryAssetId) ids.push(item.task.mediaLibraryAssetId);
            for (const id of ids) {
              metaBatchToSet[id] = metaPayload;
              if (item.task.artwork) {
                useStore.getState().setArtwork(id, item.task.artwork);
              }
            }
          }
        }
      }

      // Mevcut kütüphanede olup sistemde taranamayan (local_ veya indirilmiş) yerel dosyaları da PARALEL koru
      const existingLib = useStore.getState().library;
      const existingToCheck = existingLib.filter((item) => {
        const isFromDownloads = downloadedAssetIds.has(item.id) || downloadedUris.has(item.uri);
        const shouldPreserve = item.id.startsWith('local_') || isFromDownloads;
        return shouldPreserve && !validAudioIds.has(item.id) && !validAudioUris.has(item.uri);
      });

      if (existingToCheck.length > 0) {
        const checkedExisting = await Promise.all(
          existingToCheck.map(async (item) => {
            try {
              const info = await FileSystem.getInfoAsync(item.uri);
              return info.exists ? item : null;
            } catch {
              return null;
            }
          })
        );
        for (const item of checkedExisting) {
          if (item) {
            validAudio.unshift(item);
            validAudioIds.add(item.id);
            validAudioUris.add(item.uri);
          }
        }
      }

      if (Object.keys(metaBatchToSet).length > 0) {
        setBatchTrackMetadata(metaBatchToSet as any);
      }

      // Kütüphane listesini güncellemeden önce bekleyen arayüz etkileşimlerine yer aç
      await new Promise((r) => setTimeout(r, 0));

      // Tarama sürerken tamamlanan indirmeler taramanın başlangıç anlık
      // görüntüsünde yoktur. Store'u son kez okuyup listeye birleştir; aksi
      // halde eski tarama sonucu yeni indirilmiş parçayı listeden düşürebilir.
      const mergedAudio = mergeCompletedDownloadsIntoAssets(validAudio, {
        completedAfter: scanStartedAt,
      });
      setLibrary(mergedAudio);
      saveCachedLibrary(mergedAudio).catch(() => {});
      setStatusMessage(t('library.songs_found', { count: mergedAudio.length }));

      // Background extraction of missing metadata & artworks (nefes payı ve tek seferlik toplu kayıt ile)
      (async () => {
        try {
          // Açılışta kullanıcı arayüzünün 0ms anında tepki vermesi için 2 sn bekle
          await new Promise((r) => setTimeout(r, 2000));
          const currentMeta = useStore.getState().metadataMap;
          const missing = mergedAudio.filter((a) => !currentMeta[a.id]);
          if (missing.length === 0) return;
          const accumulatedBatch: Record<string, any> = {};
          for (let i = 0; i < missing.length; i += 50) {
            const chunk = missing.slice(i, i + 50).map((a) => ({ id: a.id, uri: a.uri }));
            const metaBatch = await getBatchMetadataAsync(chunk);
            if (Object.keys(metaBatch).length > 0) {
              Object.assign(accumulatedBatch, metaBatch);
            }
            // Her parçadan sonra arayüzün akıcı kalması için 100ms mola ver
            await new Promise((r) => setTimeout(r, 100));
          }
          if (Object.keys(accumulatedBatch).length > 0) {
            setBatchTrackMetadata(accumulatedBatch as any);
          }
        } catch (e) {
          console.warn('Batch metadata extraction error:', e);
        }
      })();
    } catch (e: any) {
      console.error('Scan error:', e);
      setStatusMessage(`${t('common.error')}: ${e?.message || e}`);
      Alert.alert(t('library.scan_error_title'), e?.message || t('library.scan_error_msg'));
    } finally {
      setIsScanning(false);
      setHasScannedOnce(true);
    }
  }, [settings, setLibrary, setIsScanning, setBatchTrackMetadata, t]);

  // Tab her görüntülendiğinde tamamlanan kütüphane indirmelerini anında eşitle
  useFocusEffect(
    useCallback(() => {
      syncCompletedDownloadsWithLibrary().catch((e) => {
        console.warn('Sync downloads on focus error:', e);
      });
    }, [])
  );

  // İlk açılışta önbellekten anında oku (0ms), ardından kütüphaneyi arka planda tara ve güncelle
  useEffect(() => {
    let isMounted = true;
    let scanTimer: ReturnType<typeof setTimeout> | null = null;

    (async () => {
      let hasCachedLibrary = false;

      if (useStore.getState().library.length === 0) {
        try {
          const cached = await getCachedLibrary();
          if (isMounted && cached && cached.length > 0) {
            setLibrary(cached);
            setHasScannedOnce(true);
            hasCachedLibrary = true;
          }
        } catch (err) {
          console.warn('Initial cached library load error:', err);
        }
      } else {
        setHasScannedOnce(true);
        hasCachedLibrary = true;
      }

      if (!isMounted) return;

      // Önbellekteki liste önce çizilsin; tarama hemen JS thread'ini meşgul
      // etmesin. Önbellek yoksa ilk kurulum için hemen taramaya başla.
      if (hasCachedLibrary) {
        scanTimer = setTimeout(() => {
          if (isMounted) scanMedia();
        }, 400);
      } else {
        scanMedia();
      }
    })();

    return () => {
      isMounted = false;
      if (scanTimer) clearTimeout(scanTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Donanım geri tuşu: Modal veya arama açıksa kapat; ana ekrandan çıkılırken kapatılınca çalma kapalıysa müziği durdur
  // useFocusEffect: başka bir sekme/ekran açıkken bu işleyici devreye girmemeli,
  // aksi halde oradan geri basınca müzik yanlışlıkla durduruluyordu.
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (selectedTrackForMenu) {
          setSelectedTrackForMenu(null);
          return true;
        }
        if (trackToEdit) {
          setTrackToEdit(null);
          return true;
        }
        if (isSortModalOpen) {
          setIsSortModalOpen(false);
          return true;
        }
        if (isSelectionMode) {
          setIsSelectionMode(false);
          setSelectedIds([]);
          return true;
        }
        if (isSearchOpen) {
          setIsSearchOpen(false);
          setSearchQuery('');
          return true;
        }

        const keepPlaying = useStore.getState().preferences?.keepPlayingWhenAppKilled ?? true;
        if (!keepPlaying) {
          TrackPlayer.stop().catch(() => {});
          TrackPlayer.reset().catch(() => {});
        }
        return false;
      };

      const backSub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
      return () => {
        backSub.remove();
      };
    }, [selectedTrackForMenu, trackToEdit, isSortModalOpen, isSearchOpen, isSelectionMode])
  );

  // Compute info once per track to avoid O(N log N) regex operations during sorting
  const libraryWithInfo = useMemo(() => {
    return library.map((asset) => {
      const meta = metadataMap[asset.id] || metadataMap[asset.uri];
      const cacheKey = `${asset.id}_${asset.modificationTime || 0}_${meta?.title || ''}_${meta?.artist || ''}`;
      let cached = TRACK_INFO_CACHE.get(cacheKey);
      if (!cached) {
        const info = getTrackDisplayInfo(asset);
        const sortKey = (info.title || '').toLocaleLowerCase('tr');
        // Arama hedefi yalnızca kullanıcı arama yaptığında hesaplanır;
        // açılışta tüm kütüphane için Unicode normalizasyonu yapmayı önler.
        cached = { title: info.title, artist: info.artist, sortKey, searchTarget: '' };

        if (TRACK_INFO_CACHE.size >= MAX_TRACK_INFO_CACHE) {
          const iter = TRACK_INFO_CACHE.keys();
          for (let i = 0; i < 500; i++) {
            const next = iter.next();
            if (next.done) break;
            TRACK_INFO_CACHE.delete(next.value);
          }
        }
        TRACK_INFO_CACHE.set(cacheKey, cached);
      }
      return {
        asset,
        cacheKey,
        info: { title: cached.title, artist: cached.artist },
        sortKey: cached.sortKey,
        searchTarget: cached.searchTarget,
      };
    });
  }, [library, metadataMap, getTrackDisplayInfo]);

  // Hızlı sıralama karşılaştırıcısı: localeCompare yerine önceden türetilmiş sortKey kullanılır (1000x daha hızlı)
  const sortComparator = useCallback(
    (
      a: { asset: MediaLibrary.Asset; info: { title: string; artist: string }; sortKey: string },
      b: { asset: MediaLibrary.Asset; info: { title: string; artist: string }; sortKey: string },
      option: SortOption
    ) => {
      switch (option) {
        case 'name_asc':
          return a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0;
        case 'name_desc':
          return a.sortKey > b.sortKey ? -1 : a.sortKey < b.sortKey ? 1 : 0;
        case 'duration_asc':
          return (a.asset.duration || 0) - (b.asset.duration || 0);
        case 'duration_desc':
          return (b.asset.duration || 0) - (a.asset.duration || 0);
        case 'date_desc':
          return compareAddedDate(b.asset, a.asset);
        case 'date_asc':
          return compareAddedDate(a.asset, b.asset);
        default:
          return 0;
      }
    },
    []
  );

  const fullSortedListWithInfo = useMemo(() => {
    return [...libraryWithInfo].sort((a, b) => sortComparator(a, b, sortOption));
  }, [libraryWithInfo, sortOption, sortComparator]);

  // The final sorted array of raw assets for TrackPlayer integration
  const fullSortedList = useMemo(() => fullSortedListWithInfo.map(item => item.asset), [fullSortedListWithInfo]);

  /**
   * Sözlerde arama için hafif parça listesi. Başlık/sanatçı zaten görünen
   * (temizlenmiş) değerlerdir; söz önbelleği kimlik ve dosya yoluyla eşlenir.
   */
  const lyricsSearchTracks = useMemo(
    () =>
      fullSortedListWithInfo.map(({ asset, info }) => ({
        id: asset.id,
        uri: asset.uri,
        title: info.title,
        artist: info.artist,
      })),
    [fullSortedListWithInfo]
  );

  /** Sorguyla sözlerde eşleşen parçalar (en fazla 6). */
  const lyricsHits = useMemo<LyricsSearchHit[]>(() => {
    if (searchQuery.trim().length < 2) return [];
    return searchLyricsCache(lyricsCache, lyricsSearchTracks, searchQuery, 6);
  }, [lyricsCache, lyricsSearchTracks, searchQuery]);

  // Displayed list (array of objects with asset and precomputed info).
  // React Compiler bu değeri kendi memoize eder; elle useMemo tutmak
  // derleyicinin memoizasyonu korumasını engelliyordu.
  const normalizedQuery = normalizeSearchText(searchQuery);
  const searchTerms = normalizedQuery ? normalizedQuery.split(' ').filter(Boolean) : [];
  const displayedList = !normalizedQuery
    ? fullSortedListWithInfo
    : fullSortedListWithInfo.filter((item) => {
        const searchTarget = resolveSearchTarget(item);
        if (searchTarget.includes(normalizedQuery)) return true;
        if (searchTerms.length <= 1) return false;
        return searchTerms.every((term) => searchTarget.includes(term));
      });

  /** Seçim modunda işlem yapılacak parçalar (görünen sırayla). */
  const selectedAssets = displayedList
    .filter((item) => selectedIds.includes(item.asset.id))
    .map((item) => item.asset);

  const router = useRouter();

  /**
   * Aramada sanatçı sonuçları.
   *
   * Kütüphane araması yalnızca parça satırlarını süzüyordu; bir sanatçı adı
   * yazınca o sanatçının sayfasına gitmenin yolu yoktu. Burada kütüphanedeki
   * sanatçılar (ortak çalışmalar dahil, normalize anahtara göre) toplanır ve
   * sorguyla eşleşenler parça sayısına göre sıralanır.
   */
  const searchArtistResults = (() => {
    if (!normalizedQuery) return [];
    const groups = new Map<string, { key: string; name: string; tracks: number }>();
    for (const item of fullSortedListWithInfo) {
      for (const rawName of artistNamesFromRow(item.info.artist)) {
        const name = rawName.trim();
        const key = normalizeArtistKey(name);
        if (!key) continue;
        const existing = groups.get(key);
        if (existing) existing.tracks += 1;
        else groups.set(key, { key, name, tracks: 1 });
      }
    }
    const results: { key: string; name: string; tracks: number }[] = [];
    for (const group of groups.values()) {
      const target = normalizeSearchText(group.name);
      const matches =
        target.includes(normalizedQuery) ||
        (searchTerms.length > 1 && searchTerms.every((term) => target.includes(term)));
      if (matches) results.push(group);
    }
    results.sort((a, b) => b.tracks - a.tracks || a.name.localeCompare(b.name));
    return results.slice(0, 6);
  })();

  const remoteDisplayedList = useMemo(() => {
    if (!searchQuery.trim()) return remoteLibrary;
    const q = normalizeSearchText(searchQuery);
    if (!q) return remoteLibrary;
    const terms = q.split(' ').filter(Boolean);
    return remoteLibrary.filter((item) => {
      const target = normalizeSearchText(`${item.title} ${item.artist}`);
      if (target.includes(q)) return true;
      if (terms.length <= 1) return false;
      return terms.every((t) => target.includes(t));
    });
  }, [remoteLibrary, searchQuery]);

  const playRemoteTrack = (item: RemoteTrackSummary) => {
    useOptimisticPlayerStore.getState().setOptimisticTrack(item, artworkMap[item.id] || null);
    if (artworkMap[item.id] && preferences.dynamicColorFromArtwork) {
      useThemeStore.getState().updateThemeFromArtwork(artworkMap[item.id]);
    }
    remoteSyncManager.sendClientCommand({
      type: 'COMMAND_PLAY_LIBRARY_TRACK',
      trackId: item.id,
      title: item.title,
      artist: item.artist,
    });
    openFullscreenPlayer();
  };

  const handleRemoteAddToQueue = (item: RemoteTrackSummary) => {
    remoteSyncManager.sendClientCommand({
      type: 'COMMAND_PLAY_LIBRARY_TRACK',
      trackId: item.id,
      title: item.title,
      artist: item.artist,
    });
    showToast(`"${item.title}" ${t('library.added_to_queue')}`);
  };

  const handleRemoteShuffleAll = useCallback(() => {
    remoteSyncManager.sendClientCommand({
      type: 'COMMAND_SET_SHUFFLE',
      enabled: true,
    });
    if (remoteLibrary.length > 0) {
      const random = remoteLibrary[Math.floor(Math.random() * remoteLibrary.length)];
      useOptimisticPlayerStore.getState().setOptimisticTrack(random, null);
      remoteSyncManager.sendClientCommand({
        type: 'COMMAND_PLAY_LIBRARY_TRACK',
        trackId: random.id,
        title: random.title,
        artist: random.artist,
      });
    } else {
      remoteSyncManager.sendClientCommand({ type: 'COMMAND_PLAY' });
    }
    openFullscreenPlayer();
    showToast(t('library.shuffle_started'));
  }, [openFullscreenPlayer, remoteLibrary, t]);

  const playTrack = async (selectedAsset: MediaLibrary.Asset) => {
    // Hızlı ardışık seçimlerde eski isteğin asenkron adımları (kuyruk okuma,
    // tema/kapak yazımı) yeni şarkının üzerine yazmasın diye istek numarası al.
    const requestId = beginPlayRequest(selectedAsset.id);
    try {
      const targetArtwork =
        metadataMap[selectedAsset.id]?.artwork || artworkMap[selectedAsset.id] || undefined;
      const meta = metadataMap[selectedAsset.id];
      const summary: RemoteTrackSummary = {
        id: selectedAsset.id,
        title: meta?.title || selectedAsset.filename,
        artist: meta?.artist || 'Unknown Artist',
        duration: selectedAsset.duration || 0,
        hasArtwork: !!targetArtwork,
      };

      // Uzak cihaz bağlantısı aktifse komutu doğrudan sunucu cihaza yönlendir.
      // Bu yolda yerel oynatıcı olmadığı için arayüz iyimser katmandan beslenir.
      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        useOptimisticPlayerStore.getState().setOptimisticTrack(summary, targetArtwork || null);
        if (targetArtwork && preferences.dynamicColorFromArtwork) {
          useThemeStore.getState().updateThemeFromArtwork(targetArtwork);
        }
        remoteSyncManager.sendClientCommand({
          type: 'COMMAND_PLAY_TRACK',
          trackId: selectedAsset.id,
          title: meta?.title || selectedAsset.filename,
          artist: meta?.artist || undefined,
        });
        openFullscreenPlayer();
        return;
      }

      // 2. Mevcut kuyrukta şarkı var mı denetle
      const queue = await TrackPlayer.getQueue();
      // Bu bekleme sırasında başka bir şarkı seçildiyse isteği bırak.
      if (!isPlayRequestCurrent(requestId)) return;
      const existingIndex = queue.findIndex(
        (item) => item.id === selectedAsset.id || item.url === selectedAsset.uri
      );

      // Şarkı zaten kuyruktaysa ve shuffle KAPALIYSA mevcut konuma atla.
      //
      // Shuffle AÇIKKEN ise (Spotify gibi) dokunulan şarkıdan başlayan YENİ ve
      // KARIŞTIRILMIŞ bir kuyruk kurulur. Aksi halde kuyruk, shuffle açılmadan
      // önceki liste düzeninde kalır ve "shuffle seçili ama sıra karışmıyor"
      // durumu ortaya çıkar.
      if (existingIndex >= 0 && !isShuffle) {
        const info = getTrackDisplayInfo(selectedAsset);
        const art = targetArtwork || null;
        const summary = {
          id: selectedAsset.id,
          title: info.title || 'Unknown Title',
          artist: info.artist || 'Unknown Artist',
          duration: selectedAsset.duration || 0,
          hasArtwork: !!art,
        };
        useOptimisticPlayerStore.getState().setOptimisticTrack(summary, art);
        if (art && useStore.getState().preferences.dynamicColorFromArtwork) {
          useThemeStore.getState().updateThemeFromArtwork(art);
        }

        try {
          await playQueueTrack(existingIndex, selectedAsset.id, requestId);
        } catch (playErr) {
          console.warn('[index.tsx] play existing track error:', playErr);
          const queue = await TrackPlayer.getQueue();
          await handlePlaybackError(playErr, queue[existingIndex], existingIndex);
        }
        openFullscreenPlayer();

        if (!targetArtwork) {
          getArtworkAsync(selectedAsset.uri, selectedAsset.id).then((art: string | null) => {
            if (art && isPlayRequestCurrent(requestId)) {
              // Yalnızca önbelleğe yaz: geç gelen kapak, şarkı başladıktan
              // sonra temayı (dolayısıyla arayüzü) değiştirmemeli.
              useStore.getState().setArtwork(selectedAsset.id, art);
            }
          });
        }
        return;
      }

      // 3. Kuyruk yoksa: tüm kütüphaneyi bağlam olarak kur ve seçilen parçayı çal.
      //    Shuffle açıkken sıra bir kez karıştırılır ve seçilen parça başa alınır.
      const tracks = fullSortedList.map((asset) => buildQueueTrack(asset));

      await startPlaybackFromLibrary({
        tracks,
        startId: selectedAsset.id,
        shuffle: isShuffle,
        smartShuffle: isShuffle ? isSmartShuffle : false,
        requestId,
      });
      if (!isPlayRequestCurrent(requestId)) return;
      openFullscreenPlayer();

      if (!targetArtwork) {
        getArtworkAsync(selectedAsset.uri, selectedAsset.id).then((art: string | null) => {
          if (art && isPlayRequestCurrent(requestId)) {
            // Geç gelen kapak sadece önbelleğe yazılır; tema/arayüz değişmez.
            useStore.getState().setArtwork(selectedAsset.id, art);
          }
        });
      }
    } catch (e) {
      console.error('Failed to play track', e);
    }
  };

  const handleAddToQueue = (asset: MediaLibrary.Asset) => {
    try {
      const meta = metadataMap[asset.id];
      const title = meta?.title || asset.filename;

      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        remoteSyncManager.sendClientCommand({
          type: 'COMMAND_QUEUE_ADD',
          trackId: asset.id,
          title,
          artist: meta?.artist || undefined,
          position: 'end',
        });
        showToast(`"${title}" ${t('library.added_to_queue')}`);
        return;
      }

      const track = buildQueueTrack(asset);
      showToast(`"${track.title}" ${t('library.added_to_queue')}`);
      addToQueue(track);
    } catch (e) {
      console.warn('Failed to add track to queue', e);
    }
  };

  /**
   * Kütüphane satırını sağdan sola kaydırmanın iki aşaması.
   *
   * 1. Aşama: parça en son kullanılan çalma listesinde değilse doğrudan oraya
   *    eklenir (seçici açılmadan hızlı ekleme).
   * 2. Aşama: parça zaten o listedeyse aynı kaydırma çalma listesi seçicisini
   *    açar; böylece başka bir listeye eklemek veya listeden çıkarmak mümkün.
   */
  const handleSwipeAddToPlaylist = (asset: MediaLibrary.Asset) => {
    try {
      const target = mostRecentPlaylist(useStore.getState().playlists);
      // Liste yoksa veya parça zaten hedef listedeyse seçiciyi aç.
      if (!target || target.trackIds.includes(asset.id)) {
        setPlaylistTarget(asset);
        return;
      }
      const added = addTracksToPlaylist(target.id, [asset.id]);
      if (added === 0) {
        setPlaylistTarget(asset);
        return;
      }
      const title =
        getTrackDisplayInfo(asset).title || metadataMap[asset.id]?.title || asset.filename;
      showToast(`"${title}" → ${target.name}`);
    } catch (e) {
      console.warn('Failed to add track to playlist by swipe', e);
    }
  };

  const handlePlayNext = (asset: MediaLibrary.Asset) => {
    try {
      const meta = metadataMap[asset.id];
      const title = meta?.title || asset.filename;

      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        remoteSyncManager.sendClientCommand({
          type: 'COMMAND_QUEUE_ADD',
          trackId: asset.id,
          title,
          artist: meta?.artist || undefined,
          position: 'next',
        });
        showToast(`"${title}" ${t('library.play_next_added')}`);
        return;
      }

      const track = buildQueueTrack(asset);
      showToast(`"${track.title}" ${t('library.play_next_added')}`);
      playNext(track);
    } catch (e) {
      console.warn('Failed to play next', e);
    }
  };

  /**
   * "Karışık çal": rastgele bir şarkıdan başlayıp tüm kütüphaneyi karıştırarak
   * çalar. Yerelde son seçilen modu (akıllı veya standart) hatırlar; remote
   * istemcide host klasik karıştırmaya geçer.
   */
  const handleShuffleAll = useCallback(async () => {
    if (fullSortedList.length === 0) return;
    try {
      if (useRemoteConnectStore.getState().isRemoteConnected()) {
        remoteSyncManager.sendClientCommand({
          type: 'COMMAND_SET_SHUFFLE',
          enabled: true,
        });
        remoteSyncManager.sendClientCommand({ type: 'COMMAND_PLAY' });
        openFullscreenPlayer();
        return;
      }

      const startIndex = Math.floor(Math.random() * fullSortedList.length);
      const startTrack = buildQueueTrack(fullSortedList[startIndex]);
      const tracks = fullSortedList.map((asset) => buildQueueTrack(asset));
      const requestId = beginPlayRequest(startTrack.id);

      const useSmart = isSmartShuffle;

      await startPlaybackFromLibrary({
        tracks,
        startId: startTrack.id,
        shuffle: true,
        smartShuffle: useSmart,
        requestId,
      });
      if (!isPlayRequestCurrent(requestId)) return;
      openFullscreenPlayer();
      showToast(useSmart ? t('library.smart_shuffle_started') : t('library.shuffle_started'));
    } catch (e) {
      console.warn('Shuffle all failed', e);
    }
  }, [buildQueueTrack, fullSortedList, isSmartShuffle, openFullscreenPlayer, t]);

  const closeSearch = () => {
    setSearchQuery('');
    setIsSearchOpen(false);
  };

  const handleSearchChange = (text: string) => {
    if (text.trim().toLowerCase() === '#runterya#') {
      closeSearch();
      toggleDevMode();
      return;
    }
    setSearchQuery(text);
  };

  const renderItem = ({
    item,
    index,
  }: {
    item: { asset: MediaLibrary.Asset; info: { title: string; artist: string } };
    index: number;
  }) => {
    const { asset, info } = item;
    const isPlayingCurrent =
      activeTrack && (activeTrack.id === asset.id || activeTrack.url === asset.uri);
    const isSelected = selectedIds.includes(asset.id);

    const renderLeftActions = () => (
      <View style={[styles.swipeLeftActionBox, { backgroundColor: theme.primary }]}>
        <Ionicons name="list" size={20} color="#ffffff" style={{ marginRight: 6 }} />
        <Text style={styles.swipeLeftActionText}>{t('library.add_to_queue')}</Text>
      </View>
    );

    const recentPlaylist = mostRecentPlaylist(playlists);
    const inRecentPlaylist = !!recentPlaylist && recentPlaylist.trackIds.includes(asset.id);

    const renderRightActions = () => (
      <View style={[styles.swipeRightActionBox, { backgroundColor: theme.primary }]}>
        <Ionicons
          name={inRecentPlaylist ? 'albums-outline' : 'add-circle-outline'}
          size={20}
          color="#ffffff"
          style={{ marginRight: 6 }}
        />
        <View style={styles.swipeRightActionTextWrap}>
          <Text style={styles.swipeRightActionText}>
            {inRecentPlaylist ? t('playlists.add_to_playlist') : t('playlists.quick_add')}
          </Text>
          <Text style={styles.swipeRightActionSub} numberOfLines={1}>
            {recentPlaylist ? recentPlaylist.name : t('playlists.empty_title')}
          </Text>
        </View>
      </View>
    );

    return (
      <View key={`track-row-${asset.id}`}>
        <Swipeable
          enabled={!isSelectionMode}
          renderLeftActions={renderLeftActions}
          renderRightActions={renderRightActions}
          friction={1}
          leftThreshold={130}
          rightThreshold={130}
          overshootLeft={false}
          overshootRight={false}
          activeOffsetX={[-20, 20]}
          failOffsetY={[-15, 15]}
          onSwipeableOpen={(direction, swipeable) => {
            swipeable?.close?.();
            if (direction === 'left') {
              handleAddToQueue(asset);
            } else if (direction === 'right') {
              handleSwipeAddToPlaylist(asset);
            }
          }}>
          <View
            style={[
              styles.trackItem,
              isPlayingCurrent && [
                styles.trackItemPlaying,
                { borderColor: theme.border, backgroundColor: theme.surface },
              ],
            ]}>
            <TouchableOpacity
              style={styles.trackMainContent}
              activeOpacity={0.7}
              onPress={() => {
                if (isSelectionMode) toggleSelected(asset.id);
                else playTrack(asset);
              }}
              onLongPress={() => {
                if (!isSelectionMode) startSelection(asset);
              }}
              delayLongPress={350}>
              {isSelectionMode ? (
                <View style={{ marginRight: 12 }}>
                  <Ionicons
                    name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                    size={22}
                    color={isSelected ? theme.primary : '#71717a'}
                  />
                </View>
              ) : null}
              <View style={{ marginRight: 12 }}>
                <TrackArtwork
                  uri={metadataMap[asset.id]?.artwork || artworkMap[asset.id]}
                  trackId={asset.id}
                  trackUri={asset.uri}
                  size={44}
                  borderRadius={10}
                  iconSize={20}
                />
              </View>
              <View style={styles.trackInfo}>
                <View style={styles.titleRow}>
                  {isPlayingCurrent ? (
                    <Ionicons
                      name="volume-high"
                      size={16}
                      color={theme.primary}
                      style={{ marginRight: 6 }}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.trackTitle,
                      isPlayingCurrent && [styles.trackTitlePlaying, { color: theme.primary }],
                    ]}
                    numberOfLines={1}>
                    {info.title}
                  </Text>
                </View>
                <Text style={styles.trackDuration} numberOfLines={1}>
                  {(() => {
                    const dur =
                      (typeof asset.duration === 'number' && asset.duration > 0
                        ? asset.duration
                        : metadataMap[asset.id]?.duration ||
                          metadataMap[asset.uri]?.duration) || 0;
                    if (dur <= 0) {
                      return info.artist ? info.artist : '';
                    }
                    const m = Math.floor(dur / 60);
                    const s = Math.floor(dur % 60)
                      .toString()
                      .padStart(2, '0');
                    return `${m}:${s}${info.artist ? ` • ${info.artist}` : ''}`;
                  })()}
                </Text>
              </View>
            </TouchableOpacity>
            {!isSelectionMode ? (
              <TouchableOpacity
                style={styles.trackMoreBtn}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                onPress={() => setSelectedTrackForMenu(asset)}>
                <Ionicons name="ellipsis-vertical" size={18} color="#a1a1aa" />
              </TouchableOpacity>
            ) : null}
          </View>
        </Swipeable>
        {/* Her 15 şarkıda bir araya zararsız banner reklam (son şarkı hariç) */}
        {(index + 1) % 15 === 0 && index !== displayedList.length - 1 ? (
          <AdBanner style={{ marginVertical: 6 }} />
        ) : null}
      </View>
    );
  };

  const renderRemoteItem = ({ item, index }: { item: RemoteTrackSummary; index: number }) => {
    const isPlayingCurrent =
      (activeTrack && activeTrack.id === item.id) ||
      (player.activeTrack && player.activeTrack.id === item.id);

    const renderLeftActions = () => (
      <View style={[styles.swipeLeftActionBox, { backgroundColor: theme.primary }]}>
        <Ionicons name="list" size={20} color="#ffffff" style={{ marginRight: 6 }} />
        <Text style={styles.swipeLeftActionText}>{t('library.add_to_queue')}</Text>
      </View>
    );

    return (
      <View key={`remote-row-${item.id}`}>
        <Swipeable
          renderLeftActions={renderLeftActions}
          friction={1}
          leftThreshold={130}
          overshootLeft={false}
          activeOffsetX={[-20, 20]}
          failOffsetY={[-15, 15]}
          onSwipeableOpen={(direction, swipeable) => {
            swipeable?.close?.();
            if (direction === 'left') {
              handleRemoteAddToQueue(item);
            }
          }}>
          <View
            style={[
              styles.trackItem,
              isPlayingCurrent && [
                styles.trackItemPlaying,
                { borderColor: theme.border, backgroundColor: theme.surface },
              ],
            ]}>
            <TouchableOpacity
              style={styles.trackMainContent}
              activeOpacity={0.7}
              onPress={() => playRemoteTrack(item)}>
              <View style={{ marginRight: 12 }}>
                <TrackArtwork
                  uri={artworkMap[item.id]}
                  trackId={item.id}
                  size={44}
                  borderRadius={10}
                  iconSize={20}
                />
              </View>
              <View style={styles.trackInfo}>
                <View style={styles.titleRow}>
                  {isPlayingCurrent ? (
                    <Ionicons
                      name="volume-high"
                      size={16}
                      color={theme.primary}
                      style={{ marginRight: 6 }}
                    />
                  ) : null}
                  <Text
                    style={[
                      styles.trackTitle,
                      isPlayingCurrent && [styles.trackTitlePlaying, { color: theme.primary }],
                    ]}
                    numberOfLines={1}>
                    {item.title}
                  </Text>
                </View>
                <Text style={styles.trackDuration} numberOfLines={1}>
                  {Math.floor(item.duration / 60)}:
                  {Math.floor(item.duration % 60)
                    .toString()
                    .padStart(2, '0')}
                  {item.artist ? ` • ${item.artist}` : ''}
                </Text>
              </View>
            </TouchableOpacity>
          </View>
        </Swipeable>
        {(index + 1) % 15 === 0 && index !== remoteDisplayedList.length - 1 ? (
          <AdBanner style={{ marginVertical: 6 }} />
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Top Header / Search Bar */}
      {isSelectionMode ? (
        <View
          style={[
            styles.selectionBar,
            { paddingTop: Math.max(insets.top, 16) + 4, borderBottomColor: theme.border },
          ]}>
          <TouchableOpacity onPress={exitSelection} style={styles.selectionCloseBtn} hitSlop={8}>
            <Ionicons name="close" size={22} color="#ffffff" />
          </TouchableOpacity>
          <Text style={styles.selectionCount} numberOfLines={1}>
            {t('library.selected_count', { count: selectedIds.length })}
          </Text>
          <TouchableOpacity
            style={styles.selectionTextBtn}
            hitSlop={8}
            onPress={() =>
              selectedIds.length >= displayedList.length && displayedList.length > 0
                ? setSelectedIds([])
                : selectAllDisplayed()
            }>
            <Text style={[styles.selectionTextBtnLabel, { color: theme.textAccent }]}>
              {selectedIds.length >= displayedList.length && displayedList.length > 0
                ? t('library.select_none')
                : t('library.select_all')}
            </Text>
          </TouchableOpacity>
        </View>
      ) : isSearchOpen ? (
        <View style={[styles.searchBarContainer, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
          <TouchableOpacity onPress={closeSearch} style={styles.searchBackBtn}>
            <Ionicons name="arrow-back" size={22} color="#ffffff" />
          </TouchableOpacity>
          <View style={styles.searchInputWrapper}>
            <Ionicons name="search" size={18} color="#71717a" style={styles.searchInnerIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder={t('library.search_placeholder')}
              placeholderTextColor="#71717a"
              value={searchQuery}
              onChangeText={handleSearchChange}
              returnKeyType="search"
              onSubmitEditing={() => commitSearch(searchQuery)}
              autoFocus
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')} style={styles.searchClearBtn}>
                <Ionicons name="close-circle" size={18} color="#71717a" />
              </TouchableOpacity>
            )}
          </View>
        </View>
      ) : (
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
          <View>
            <Text style={styles.headerTitle}>{t('library.title')}</Text>
            <Text style={styles.headerSubtitle}>
              {isShowingRemoteLibrary
                ? `${connectedDeviceName ? `${connectedDeviceName} • ` : ''}${remoteLibrary.length} ${t('library.songs_registered')}`
                : isScanning && library.length > 0
                ? t('library.updating_library')
                : `${library.length} ${t('library.songs_registered')}`}
            </Text>
          </View>
          <View style={styles.headerRightActions}>
            <TouchableOpacity
              style={styles.headerActionBtn}
              onPress={() => setIsSearchOpen(true)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="search" size={20} color="#ffffff" />
            </TouchableOpacity>

            {!isShowingRemoteLibrary && (
              <TouchableOpacity
                style={styles.headerActionBtn}
                onPress={() => setIsSortModalOpen(true)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="swap-vertical" size={20} color="#ffffff" />
              </TouchableOpacity>
            )}

            {/* Karışık çal: rastgele bir şarkıdan başlayan karışık kuyruk */}
            <TouchableOpacity
              style={[styles.headerActionBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
              onPress={isShowingRemoteLibrary ? handleRemoteShuffleAll : handleShuffleAll}
              disabled={isShowingRemoteLibrary ? remoteLibrary.length === 0 : library.length === 0}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="shuffle" size={20} color="#ffffff" />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Floating Queue Toast Notification */}
      {queueToast ? (
        <View style={[styles.toastCard, { borderColor: theme.border }]}>
          <Ionicons
            name="checkmark-circle"
            size={16}
            color={theme.primary}
            style={{ marginRight: 6 }}
          />
          <Text style={styles.toastText} numberOfLines={1}>
            {queueToast}
          </Text>
        </View>
      ) : null}

      {/* Seçim modu eylemleri */}
      {isSelectionMode ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.selectionActions}
          style={styles.selectionActionsScroll}>
          <TouchableOpacity
            style={[styles.selectionAction, { borderColor: theme.border }]}
            activeOpacity={0.75}
            disabled={selectedIds.length === 0}
            onPress={() => handleBulkAddToQueue('next')}>
            <Ionicons name="play-forward-outline" size={20} color={theme.textAccent} />
            <Text style={styles.selectionActionLabel}>{t('library.play_selected_next')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.selectionAction, { borderColor: theme.border }]}
            activeOpacity={0.75}
            disabled={selectedIds.length === 0}
            onPress={() => handleBulkAddToQueue('end')}>
            <Ionicons name="list-outline" size={20} color={theme.textAccent} />
            <Text style={styles.selectionActionLabel}>{t('library.add_to_queue')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.selectionAction, { borderColor: theme.border }]}
            activeOpacity={0.75}
            disabled={selectedIds.length === 0}
            onPress={() => {
              // Seçilen tüm parçalar tek seferde eklenir.
              setBulkPlaylistIds(selectedIds);
            }}>
            <Ionicons name="add-circle-outline" size={20} color={theme.textAccent} />
            <Text style={styles.selectionActionLabel}>{t('playlists.add_short')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.selectionAction, { borderColor: theme.border }]}
            activeOpacity={0.75}
            disabled={selectedIds.length === 0}
            onPress={handleBulkHide}>
            <Ionicons name="eye-off-outline" size={20} color={theme.textAccent} />
            <Text style={styles.selectionActionLabel}>{t('library.hide_track')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.selectionAction, { borderColor: theme.border }]}
            activeOpacity={0.75}
            disabled={selectedIds.length === 0}
            onPress={handleBulkDelete}>
            <Ionicons name="trash-outline" size={20} color="#f87171" />
            <Text style={[styles.selectionActionLabel, { color: '#f87171' }]}>
              {t('library.delete_track')}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      ) : null}

      {/* Track List */}
      <FlashList
        data={isShowingRemoteLibrary ? (remoteDisplayedList as any) : displayedList}
        keyExtractor={(item: any) => (isShowingRemoteLibrary ? item.id : item.asset.id)}
        renderItem={isShowingRemoteLibrary ? (renderRemoteItem as any) : renderItem}
        /**
         * Reklam yerleşimi her 15 satırda bir korunur. Ayrı `getItemType`
         * sayesinde FlashList reklamlı satırları reklamsızlarla aynı geri
         * dönüşüm havuzunda karıştırmaz; yükseklik farkı zıplamaya yol açmaz.
         */
        getItemType={(_item: any, index: number) => {
          const total = isShowingRemoteLibrary ? remoteDisplayedList.length : displayedList.length;
          const hasAd = (index + 1) % 15 === 0 && index !== total - 1;
          return hasAd ? 'row-with-ad' : 'row';
        }}
        contentContainerStyle={styles.listContent}
        style={{ flex: 1 }}
        ListHeaderComponent={
          <>
            {isShowingRemoteLibrary && (
              <View style={[styles.remoteBanner, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <Ionicons name="wifi" size={16} color={theme.primary} style={{ marginRight: 8 }} />
                <Text style={styles.remoteBannerText} numberOfLines={1}>
                  {connectedDeviceName ? t('remote.device_library', { name: connectedDeviceName }) : t('remote.remote_library')}
                </Text>
                <TouchableOpacity
                  style={[styles.remoteRefreshBtn, { borderColor: theme.border }]}
                  onPress={() => remoteSyncManager.fetchRemoteLibrary()}
                  disabled={isRemoteLibraryLoading}>
                  <Ionicons
                    name="refresh"
                    size={14}
                    color="#ffffff"
                    style={isRemoteLibraryLoading ? { opacity: 0.5 } : undefined}
                  />
                </TouchableOpacity>
              </View>
            )}

            {!isShowingRemoteLibrary && isSelectionMode ? (
              <Text style={styles.selectionHint}>{t('library.selection_hint')}</Text>
            ) : null}

            {!isShowingRemoteLibrary && !isSelectionMode && isSearchOpen && !searchQuery.trim() && recentSearches.length > 0 ? (
              <View style={[styles.searchPanel, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <View style={styles.searchPanelHeader}>
                  <Text style={styles.searchPanelTitle}>{t('library.recent_searches')}</Text>
                  <TouchableOpacity onPress={clearSearchHistory} hitSlop={8}>
                    <Text style={[styles.searchPanelAction, { color: theme.textAccent }]}>
                      {t('library.clear_recent_searches')}
                    </Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.recentChipRow}>
                  {recentSearches.map((term) => (
                    <TouchableOpacity
                      key={term}
                      style={[styles.recentChip, { borderColor: theme.border }]}
                      activeOpacity={0.75}
                      onPress={() => setSearchQuery(term)}>
                      <Ionicons name="time-outline" size={13} color="#a1a1aa" />
                      <Text style={styles.recentChipText} numberOfLines={1}>
                        {term}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            ) : null}

            {!isShowingRemoteLibrary && !isSelectionMode && isSearchOpen && searchArtistResults.length > 0 ? (
              <View style={[styles.artistResultsPanel, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <Text style={styles.artistResultsTitle}>{t('library.artists')}</Text>
                {searchArtistResults.map((artist) => (
                  <TouchableOpacity
                    key={`artist-${artist.key}`}
                    style={styles.artistResultRow}
                    activeOpacity={0.75}
                    onPress={() => {
                      closeSearch();
                      router.push({ pathname: '/artist', params: { name: artist.name } });
                    }}>
                    <View style={[styles.artistAvatar, { backgroundColor: `${theme.primary}26` }]}>
                      <Text style={[styles.artistAvatarText, { color: theme.primary }]}>
                        {artist.name.charAt(0).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.artistResultInfo}>
                      <Text style={styles.artistResultName} numberOfLines={1}>
                        {artist.name}
                      </Text>
                      <Text style={styles.artistResultMeta} numberOfLines={1}>
                        {t('library.artist_track_count', { count: artist.tracks })}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color="#71717a" />
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {!isShowingRemoteLibrary && !isSelectionMode && isSearchOpen && lyricsHits.length > 0 ? (
              <LyricsMatchesPanel
                hits={lyricsHits}
                theme={theme}
                onOpenTrack={openLyricsHit}
              />
            ) : null}

            {(isShowingRemoteLibrary ? remoteDisplayedList.length > 0 : displayedList.length > 0) ? (
              <AdBanner style={{ marginBottom: 8 }} />
            ) : null}
          </>
        }
        ListFooterComponent={
          (isShowingRemoteLibrary ? remoteDisplayedList.length : displayedList.length) >= 20 ? (
            <AdBanner style={{ marginTop: 8, marginBottom: 16 }} />
          ) : null
        }
        refreshControl={
          isShowingRemoteLibrary ? (
            <RefreshControl
              refreshing={isRemoteLibraryLoading}
              onRefresh={() => remoteSyncManager.fetchRemoteLibrary()}
              tintColor={theme.primary}
              colors={[theme.primary]}
            />
          ) : (
            <RefreshControl
              refreshing={isScanning}
              onRefresh={scanMedia}
              tintColor={theme.primary}
              colors={[theme.primary]}
            />
          )
        }
        ListEmptyComponent={
          isShowingRemoteLibrary ? (
            isRemoteLibraryLoading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color={theme.primary} />
                <Text style={[styles.statusText, { color: theme.primary }]}>
                  {t('remote.fetching_library')}
                </Text>
              </View>
            ) : (
              <View style={styles.centerBox}>
                <Ionicons name="wifi-outline" size={48} color="#3f3f46" />
                <Text style={styles.emptyText}>
                  {searchQuery ? t('library.no_matching_tracks') : t('remote.no_remote_tracks')}
                </Text>
                {!searchQuery && (
                  <TouchableOpacity
                    style={[styles.rescanBtn, { backgroundColor: theme.primary }]}
                    onPress={() => remoteSyncManager.fetchRemoteLibrary()}>
                    <Text style={styles.rescanBtnText}>{t('library.rescan')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )
          ) : (
            (isScanning || !hasScannedOnce) ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="large" color={theme.primary} />
                <Text style={[styles.statusText, { color: theme.primary }]}>
                  {statusMessage || t('library.scanning')}
                </Text>
              </View>
            ) : (
              <View style={styles.centerBox}>
                <Ionicons name="musical-notes-outline" size={48} color="#3f3f46" />
                <Text style={styles.emptyText}>
                  {searchQuery ? t('library.no_matching_tracks') : t('library.no_tracks_yet')}
                </Text>
                {!searchQuery && (
                  <TouchableOpacity style={[styles.rescanBtn, { backgroundColor: theme.primary }]} onPress={scanMedia}>
                    <Text style={styles.rescanBtnText}>{t('library.rescan')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )
          )
        }
      />

      {/* Sort Option Modal */}
      <Modal
        visible={isSortModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsSortModalOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setIsSortModalOpen(false)}>
          <Pressable style={styles.sortModalCard} onPress={(e) => e.stopPropagation()}>
            <View style={styles.sortModalHeader}>
              <Text style={styles.sortModalTitle}>{t('library.sort_options_title')}</Text>
              <TouchableOpacity onPress={() => setIsSortModalOpen(false)}>
                <Ionicons name="close" size={20} color="#a1a1aa" />
              </TouchableOpacity>
            </View>
            {sortOptions.map((item) => {
              const isSelected = sortOption === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.sortOptionRow,
                    isSelected && [styles.sortOptionRowActive, { borderColor: theme.primary }],
                  ]}
                  onPress={() => {
                    updatePreferences({ defaultSortOption: item.id });
                    setIsSortModalOpen(false);
                  }}>
                  <View style={styles.sortOptionLeft}>
                    <Ionicons
                      name={item.icon}
                      size={18}
                      color={isSelected ? theme.primary : '#a1a1aa'}
                      style={{ marginRight: 12 }}
                    />
                    <Text
                      style={[
                        styles.sortOptionLabel,
                        isSelected && [styles.sortOptionLabelActive, { color: theme.primary }],
                      ]}>
                      {item.label}
                    </Text>
                  </View>
                  {isSelected && <Ionicons name="checkmark" size={18} color={theme.primary} />}
                </TouchableOpacity>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Track Item Action Menu Modal */}
      <Modal
        visible={selectedTrackForMenu != null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedTrackForMenu(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setSelectedTrackForMenu(null)}>
          <Pressable style={styles.actionMenuCard} onPress={(e) => e.stopPropagation()}>
            {selectedTrackForMenu && (
              <>
                <View style={styles.actionMenuHeader}>
                  <Text style={styles.actionMenuTitle} numberOfLines={1}>
                    {getTrackDisplayInfo(selectedTrackForMenu).title}
                  </Text>
                  <Text style={styles.actionMenuSubtitle} numberOfLines={1}>
                    {getTrackDisplayInfo(selectedTrackForMenu).artist || t('common.unknown_artist')}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.actionMenuItem}
                  onPress={() => {
                    handlePlayNext(selectedTrackForMenu);
                    setSelectedTrackForMenu(null);
                  }}>
                  <Ionicons name="play-skip-forward" size={18} color={theme.primary} style={{ marginRight: 12 }} />
                  <Text style={styles.actionMenuText}>{t('library.play_next')}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionMenuItem}
                  onPress={() => {
                    handleAddToQueue(selectedTrackForMenu);
                    setSelectedTrackForMenu(null);
                  }}>
                  <Ionicons name="list" size={18} color={theme.primary} style={{ marginRight: 12 }} />
                  <Text style={styles.actionMenuText}>{t('library.add_to_queue')}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionMenuItem}
                  onPress={() => {
                    setPlaylistTarget(selectedTrackForMenu);
                    setSelectedTrackForMenu(null);
                  }}>
                  <Ionicons name="add-circle-outline" size={18} color={theme.primary} style={{ marginRight: 12 }} />
                  <Text style={styles.actionMenuText}>{t('playlists.add_to_playlist')}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionMenuItem}
                  onPress={() => {
                    const info = getTrackDisplayInfo(selectedTrackForMenu);
                    setTrackToEdit({
                      id: selectedTrackForMenu.id,
                      uri: selectedTrackForMenu.uri,
                      title: info.title,
                      artist: info.artist,
                      album: metadataMap[selectedTrackForMenu.id]?.album,
                      artwork: metadataMap[selectedTrackForMenu.id]?.artwork || artworkMap[selectedTrackForMenu.id] || null,
                      originalArtwork: null,
                    });
                    setSelectedTrackForMenu(null);
                  }}>
                  <Ionicons name="pencil-outline" size={18} color={theme.primary} style={{ marginRight: 12 }} />
                  <Text style={styles.actionMenuText}>{t('library.edit_info')}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.actionMenuItem, styles.actionMenuItemDestructive]}
                  onPress={() => {
                    Alert.alert(
                      t('library.hide_track'),
                      t('library.hide_confirm_msg'),
                      [
                        { text: t('common.cancel'), style: 'cancel' },
                        {
                          text: t('library.hide_track'),
                          style: 'destructive',
                          onPress: () => handleHideTrack(selectedTrackForMenu),
                        },
                      ]
                    );
                  }}>
                  <Ionicons name="eye-off-outline" size={18} color="#ef4444" style={{ marginRight: 12 }} />
                  <Text style={styles.actionMenuTextDestructive}>{t('library.hide_track')}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.actionMenuItem, styles.actionMenuItemDestructive]}
                  onPress={() => handleDeleteTrack(selectedTrackForMenu)}>
                  <Ionicons name="trash-outline" size={18} color="#ef4444" style={{ marginRight: 12 }} />
                  <Text style={styles.actionMenuTextDestructive}>{t('library.delete_track')}</Text>
                </TouchableOpacity>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Track Metadata & Artwork Editor Modal */}
      <EditTrackModal
        visible={trackToEdit != null}
        track={trackToEdit}
        onClose={() => setTrackToEdit(null)}
      />

      {/* Kütüphaneden seçilen parçayı çalma listesine ekleme */}
      <AddToPlaylistModal
        visible={playlistTarget != null}
        trackIds={playlistTarget ? [playlistTarget.id] : []}
        trackTitle={
          playlistTarget
            ? getTrackDisplayInfo(playlistTarget).title || undefined
            : undefined
        }
        onClose={() => setPlaylistTarget(null)}
      />

      {/* Çoklu seçimden çalma listesine ekleme */}
      <AddToPlaylistModal
        visible={bulkPlaylistIds != null}
        trackIds={bulkPlaylistIds ?? []}
        trackTitle={
          bulkPlaylistIds
            ? t('library.selected_count', { count: bulkPlaylistIds.length })
            : undefined
        }
        onClose={() => setBulkPlaylistIds(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121212',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#71717a',
    marginTop: 2,
    fontWeight: '500',
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  selectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  selectionCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    marginRight: 12,
  },
  selectionCount: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
  selectionTextBtn: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  selectionTextBtnLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  selectionActions: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  selectionActionsScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  selectionAction: {
    minWidth: 84,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  selectionActionLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#a1a1aa',
    textAlign: 'center',
  },
  selectionHint: {
    fontSize: 12,
    color: '#71717a',
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  searchPanel: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
  },
  /** Arama sırasında eşleşen sanatçılar paneli. */
  artistResultsPanel: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  artistResultsTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#a1a1aa',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  artistResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
  },
  artistAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artistAvatarText: {
    fontSize: 16,
    fontWeight: '700',
  },
  artistResultInfo: {
    flex: 1,
  },
  artistResultName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#ffffff',
  },
  artistResultMeta: {
    fontSize: 12,
    color: '#a1a1aa',
    marginTop: 1,
  },
  searchPanelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  searchPanelTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#a1a1aa',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  searchPanelAction: {
    fontSize: 12,
    fontWeight: '600',
  },
  recentChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: '100%',
  },
  recentChipText: {
    fontSize: 12,
    color: '#d4d4d8',
    flexShrink: 1,
  },
  headerActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    // Cam buton: saydam dolgu + ince saydam kenarlik.
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },
  searchBackBtn: {
    padding: 6,
    marginRight: 6,
  },
  searchInputWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 42,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  searchInnerIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    color: '#ffffff',
    fontSize: 14,
  },
  searchClearBtn: {
    padding: 4,
  },
  toastCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1c1917',
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginHorizontal: 16,
    borderRadius: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.4)',
  },
  toastText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 136, // MiniPlayer ve TabBar'ın altında kalmaması için
  },
  trackItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181b',
    padding: 10,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  trackItemPlaying: {
    borderColor: 'rgba(59, 130, 246, 0.5)',
    backgroundColor: '#1e2430',
  },
  trackMainContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  trackInfo: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  trackTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#ffffff',
    flex: 1,
  },
  trackTitlePlaying: {
    color: '#ffffff',
    fontWeight: '700',
  },
  trackDuration: {
    fontSize: 12,
    color: '#71717a',
    marginTop: 3,
  },
  trackMoreBtn: {
    padding: 8,
  },
  swipeLeftActionBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#27272a',
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: 14,
    marginBottom: 8,
    marginRight: 6,
  },
  swipeLeftActionText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  swipeRightActionBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 14,
    marginBottom: 8,
    marginLeft: 6,
  },
  swipeRightActionTextWrap: {
    maxWidth: 160,
  },
  swipeRightActionText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  swipeRightActionSub: {
    color: 'rgba(255, 255, 255, 0.82)',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 1,
  },
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 80,
  },
  statusText: {
    color: '#a1a1aa',
    marginTop: 12,
    fontSize: 14,
  },
  emptyText: {
    color: '#71717a',
    marginTop: 12,
    fontSize: 15,
  },
  rescanBtn: {
    marginTop: 16,
    backgroundColor: '#27272a',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  rescanBtnText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 14,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  sortModalCard: {
    width: '100%',
    backgroundColor: '#18181b',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  sortModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
  },
  sortModalTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
  sortOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  sortOptionRowActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  sortOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sortOptionLabel: {
    fontSize: 14,
    color: '#a1a1aa',
    fontWeight: '500',
  },
  sortOptionLabelActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  actionMenuCard: {
    width: '100%',
    backgroundColor: '#18181b',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#27272a',
  },
  actionMenuHeader: {
    paddingBottom: 14,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
  },
  actionMenuTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  actionMenuSubtitle: {
    color: '#71717a',
    fontSize: 13,
    marginTop: 2,
  },
  actionMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  actionMenuItemDestructive: {
    marginTop: 4,
  },
  actionMenuText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  actionMenuTextDestructive: {
    color: '#ef4444',
    fontSize: 14,
    fontWeight: '600',
  },
  remoteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  remoteBannerText: {
    flex: 1,
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  remoteRefreshBtn: {
    padding: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
