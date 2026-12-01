import { useCallback, useMemo } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  StyleSheet,
  Text,
  View,
  type AlertButton,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveTrack } from 'react-native-track-player';
import type * as MediaLibrary from 'expo-media-library/legacy';

import { TouchableOpacity } from '../components/ui/TouchableOpacity';
import { PlaylistCover } from '../components/PlaylistCover';
import { TrackArtwork } from '../components/TrackArtwork';
import { useStore } from '../store/useStore';
import { usePlayerUIStore } from '../store/usePlayerUIStore';
import { useThemeStore } from '../store/useThemeStore';
import { useTranslation } from '../services/i18n';
import {
  partitionPlaylistTracks,
  playlistTrackCount,
} from '../services/playlists';
import { buildQueueTrack } from '../services/trackDisplay';
import { startPlaybackFromLibrary } from '../services/queueController';
import { formatToolDuration } from '../services/libraryTools';
import { consumeBackTarget } from '../services/navHistory';
import { useSmartPlaylists } from '../hooks/useSmartPlaylists';
import {
  isSmartPlaylistId,
  type SmartPlaylistKind,
} from '../services/smartPlaylists';

interface PlaylistRow {
  trackId: string;
  /** Listede kaçıncı sırada olduğu (taşıma işlemleri için). */
  index: number;
  asset: MediaLibrary.Asset | null;
}

export default function PlaylistDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const theme = useThemeStore((state) => state.theme);
  const openFullscreenPlayer = usePlayerUIStore((state) => state.openFullscreenPlayer);
  const activeTrack = useActiveTrack();

  const playlistId = Array.isArray(params.id) ? params.id[0] : params.id;
  const storedPlaylist = useStore((state) =>
    state.playlists.find((entry) => entry.id === playlistId)
  );
  const library = useStore((state) => state.library);
  const metadataMap = useStore((state) => state.metadataMap);
  const artworkMap = useStore((state) => state.artworkMap);
  const removeTrackFromPlaylist = useStore((state) => state.removeTrackFromPlaylist);
  const movePlaylistTrack = useStore((state) => state.movePlaylistTrack);

  /**
   * Otomatik listeler (en çok dinlenenler, sanatçı mixi, hiç dinlemediklerin)
   * kalıcı kayıtta YOKTUR; içerikleri dinleme verisinden burada üretilir.
   * Bu yüzden bu ekran onları salt okunur bir "görünüm" olarak çözer.
   */
  const isSmartId = isSmartPlaylistId(playlistId);
  const { playlists: smartPlaylists, isLoading: isSmartLoading } = useSmartPlaylists({
    enabled: isSmartId,
  });
  const smartPlaylist = useMemo(
    () =>
      isSmartId
        ? smartPlaylists.find((entry) => entry.id === playlistId) ?? null
        : null,
    [isSmartId, playlistId, smartPlaylists]
  );
  const isReadOnly = !!smartPlaylist;

  const smartPlaylistTitle = useCallback(
    (kind: SmartPlaylistKind): string => {
      switch (kind) {
        case 'top-tracks':
          return t('playlists.smart_top_tracks');
        case 'top-artists':
          return t('playlists.smart_top_artists');
        default:
          return t('playlists.smart_discover');
      }
    },
    [t]
  );

  /**
   * Ekranın geri kalanı tek bir `playlist` şekli bekler. Otomatik listeler
   * için aynı şekil üretilir; böylece oynatma, satır çizimi ve eksik parça
   * işaretleme kodu iki kez yazılmaz.
   */
  const playlist = useMemo(() => {
    if (smartPlaylist) {
      const now = 0;
      return {
        id: smartPlaylist.id,
        name: smartPlaylistTitle(smartPlaylist.kind),
        trackIds: smartPlaylist.trackIds,
        createdAt: now,
        updatedAt: now,
        isLiked: false,
      };
    }
    return storedPlaylist ?? null;
  }, [smartPlaylist, smartPlaylistTitle, storedPlaylist]);

  /**
   * Yalnızca cihazda bulunan (ve gizlenmemiş) parçalar çalınabilir. Gizlenen
   * parçalar da "Cihazda yok" olarak işaretlenir: kullanıcı parçayı bilinçli
   * olarak kütüphaneden çıkardıysa listede sessizce çalınmamalı.
   */
  const assetById = useMemo(() => {
    const map = new Map<string, MediaLibrary.Asset>();
    for (const asset of library) map.set(asset.id, asset);
    return map;
  }, [library]);

  const availability = useMemo(
    () =>
      partitionPlaylistTracks(
        playlist?.trackIds ?? [],
        assetById.keys()
      ),
    [assetById, playlist?.trackIds]
  );

  const rows = useMemo<PlaylistRow[]>(() => {
    if (!playlist) return [];
    return playlist.trackIds.map((trackId, index) => ({
      trackId,
      index,
      asset: assetById.get(trackId) ?? null,
    }));
  }, [assetById, playlist]);

  const availableQueue = useMemo(
    () =>
      availability.available
        .map((trackId) => assetById.get(trackId))
        .filter((asset): asset is MediaLibrary.Asset => Boolean(asset))
        .map((asset) => buildQueueTrack(asset, metadataMap, artworkMap)),
    [artworkMap, assetById, availability.available, metadataMap]
  );

  const missingCount = availability.missing.length;

  const startPlayback = useCallback(
    async (startId: string, shuffle: boolean) => {
      if (availableQueue.length === 0) {
        Alert.alert(t('playlists.empty_playlist_title'), t('playlists.no_playable_tracks'));
        return;
      }
      try {
        await startPlaybackFromLibrary({
          tracks: availableQueue,
          startId,
          shuffle,
        });
        openFullscreenPlayer();
      } catch (error) {
        console.warn('Failed to play playlist:', error);
        Alert.alert(t('common.error'), t('playlists.play_failed'));
      }
    },
    [availableQueue, openFullscreenPlayer, t]
  );

  const handlePlayAll = useCallback(() => {
    const first = availableQueue[0];
    if (!first) {
      Alert.alert(t('playlists.empty_playlist_title'), t('playlists.no_playable_tracks'));
      return;
    }
    startPlayback(first.id, false);
  }, [availableQueue, startPlayback, t]);

  const handleShuffle = useCallback(() => {
    const first = availableQueue[0];
    if (!first) {
      Alert.alert(t('playlists.empty_playlist_title'), t('playlists.no_playable_tracks'));
      return;
    }
    startPlayback(first.id, true);
  }, [availableQueue, startPlayback, t]);

  const handlePressRow = useCallback(
    (row: PlaylistRow) => {
      if (!row.asset) {
        Alert.alert(t('playlists.missing_track'), t('playlists.missing_track_desc'));
        return;
      }
      startPlayback(row.asset.id, false);
    },
    [startPlayback, t]
  );

  const handleOpenRowMenu = useCallback(
    (row: PlaylistRow) => {
      if (!playlist) return;
      // Otomatik listeler salt okunurdur: taşıma/çıkarma işlemi sunulmaz.
      if (isReadOnly) return;
      const total = playlist.trackIds.length;
      const buttons: AlertButton[] = [];
      if (row.index > 0) {
        buttons.push({
          text: t('playlists.move_up'),
          onPress: () => movePlaylistTrack(playlist.id, row.index, row.index - 1),
        });
      }
      if (row.index < total - 1) {
        buttons.push({
          text: t('playlists.move_down'),
          onPress: () => movePlaylistTrack(playlist.id, row.index, row.index + 1),
        });
      }
      buttons.push({
        text: t('playlists.remove_from_playlist'),
        style: 'destructive',
        onPress: () => removeTrackFromPlaylist(playlist.id, row.trackId),
      });
      buttons.push({ text: t('common.cancel'), style: 'cancel' });
      Alert.alert(t('playlists.track_menu_title'), undefined, buttons);
    },
    [isReadOnly, movePlaylistTrack, playlist, removeTrackFromPlaylist, t]
  );

  const handleBack = useCallback(() => {
    // Sekme yönlendiricisinde `router.back()` ilk sekmeye düşebildiği için
    // gerçek rota geçmişi tercih edilir (bkz. navHistory).
    const target = consumeBackTarget('/playlist');
    if (target && target !== '/playlist') {
      router.navigate(target);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.navigate('/playlists');
  }, [router]);

  // Android donanım geri tuşu: liste detayından geldiği ekrana döner.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        handleBack();
        return true;
      });
      return () => sub.remove();
    }, [handleBack])
  );

  const renderRow = useCallback(
    ({ item }: { item: PlaylistRow }) => {
      const missing = !item.asset;
      const info = item.asset
        ? buildQueueTrack(item.asset, metadataMap, artworkMap)
        : null;
      const activeId = activeTrack?.id;
      const isActive =
        !!info && !!activeId && (activeId === info.id || activeId === info.url);
      return (
        <TouchableOpacity
          style={[styles.row, missing && styles.rowMissing]}
          onPress={() => handlePressRow(item)}
          onLongPress={isReadOnly ? undefined : () => handleOpenRowMenu(item)}
          delayLongPress={350}>
          {item.asset ? (
            <TrackArtwork trackId={item.asset.id} size={46} borderRadius={10} />
          ) : (
            <View style={styles.missingCover}>
              <Ionicons name="cloud-offline-outline" size={20} color="#71717a" />
            </View>
          )}
          <View style={styles.rowTextBox}>
            <Text
              style={[
                styles.rowTitle,
                missing && styles.rowTitleMissing,
                isActive && !missing && { color: theme.primary },
              ]}
              numberOfLines={1}>
              {info?.title || t('common.unknown_track')}
            </Text>
            <Text style={styles.rowSubtitle} numberOfLines={1}>
              {missing
                ? t('playlists.missing_track')
                : info?.artist || t('common.unknown_artist')}
            </Text>
          </View>
          {!missing && item.asset?.duration ? (
            <Text style={styles.rowDuration}>
              {formatToolDuration(item.asset.duration)}
            </Text>
          ) : null}
          {isReadOnly ? null : (
            <TouchableOpacity
              style={styles.rowMenuButton}
              onPress={() => handleOpenRowMenu(item)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="ellipsis-vertical" size={18} color="#71717a" />
            </TouchableOpacity>
          )}
        </TouchableOpacity>
      );
    },
    [
      activeTrack?.id,
      artworkMap,
      handleOpenRowMenu,
      handlePressRow,
      isReadOnly,
      metadataMap,
      t,
      theme.primary,
    ]
  );

  if (!playlist) {
    /*
     * Otomatik listeler dinleme verisinden üretilir; ilk açılışta sorgu
     * bitmeden içerik boş olur. Bu kısa sürede "bulunamadı" göstermek yanlış
     * olurdu, bu yüzden yalnızca otomatik listelerde yükleniyor durumu çizilir.
     */
    const isLoadingSmart = isSmartId && isSmartLoading;
    return (
      <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerBar}>
          <TouchableOpacity style={styles.backButton} onPress={handleBack}>
            <Ionicons name="chevron-back" size={24} color="#ffffff" />
          </TouchableOpacity>
        </View>
        {isLoadingSmart ? (
          <ActivityIndicator style={styles.notFoundText} color={theme.primary} />
        ) : (
          <Text style={styles.notFoundText}>{t('playlists.not_found')}</Text>
        )}
      </View>
    );
  }

  const total = playlistTrackCount(playlist);

  const listHeader = (
    <View style={styles.header}>
      <PlaylistCover trackIds={playlist.trackIds} size={120} isLiked={playlist.isLiked} />
      {playlist.isLiked ? (
        <View style={styles.likedBadge}>
          <Ionicons name="heart" size={11} color="#ef4444" />
          <Text style={styles.likedBadgeText}>{t('playlists.liked_title')}</Text>
        </View>
      ) : null}
      {isReadOnly ? (
        <View style={[styles.likedBadge, { backgroundColor: `${theme.primary}1f` }]}>
          <Ionicons name="sparkles" size={11} color={theme.primary} />
          <Text style={[styles.likedBadgeText, { color: theme.primary }]}>
            {t('playlists.smart_badge')}
          </Text>
        </View>
      ) : null}
      <Text style={styles.title} numberOfLines={2}>
        {playlist.name}
      </Text>
      <Text style={styles.subtitle}>
        {t('playlists.song_count', { count: String(total) })}
        {missingCount > 0 ? ` · ${t('playlists.missing_count', { count: String(missingCount) })}` : ''}
      </Text>
      {isReadOnly ? (
        <Text style={styles.readOnlyHint}>{t('playlists.smart_readonly_hint')}</Text>
      ) : null}
      <View style={styles.actions}>
        <TouchableOpacity
          style={[
            styles.playButton,
            {
              backgroundColor:
                availableQueue.length > 0 ? theme.primary : 'rgba(255,255,255,0.08)',
            },
          ]}
          onPress={handlePlayAll}>
          <Ionicons
            name="play"
            size={18}
            color={availableQueue.length > 0 ? '#000000' : '#71717a'}
          />
          <Text
            style={[
              styles.playButtonText,
              { color: availableQueue.length > 0 ? '#000000' : '#71717a' },
            ]}>
            {t('playlists.play_all')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.shuffleButton,
            {
              borderColor: theme.border,
              opacity: availableQueue.length > 0 ? 1 : 0.5,
            },
          ]}
          onPress={handleShuffle}
          disabled={availableQueue.length === 0}>
          <Ionicons name="shuffle" size={18} color={theme.primary} />
          <Text style={[styles.shuffleButtonText, { color: theme.primary }]}>
            {t('playlists.shuffle_all')}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={[styles.headerBar, { paddingTop: insets.top + 6 }]}>
        <TouchableOpacity style={styles.backButton} onPress={handleBack}>
          <Ionicons name="chevron-back" size={24} color="#ffffff" />
        </TouchableOpacity>
      </View>

      <FlashList
        data={rows}
        keyExtractor={(item) => `playlist-track-${item.trackId}`}
        renderItem={renderRow}
        ListHeaderComponent={listHeader}
        extraData={`${playlist.name}|${playlist.trackIds.length}|${activeTrack?.id ?? ''}`}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="musical-notes-outline" size={30} color="#52525b" />
            <Text style={styles.emptyTitle}>{t('playlists.empty_playlist_title')}</Text>
            <Text style={styles.emptyDesc}>{t('playlists.empty_playlist_desc')}</Text>
          </View>
        }
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 16) + 110,
        }}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121212',
  },
  headerBar: {
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingBottom: 18,
  },
  title: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 14,
  },
  likedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 9,
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
  },
  likedBadgeText: {
    color: '#ef4444',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  subtitle: {
    color: '#a1a1aa',
    fontSize: 13,
    marginTop: 4,
  },
  readOnlyHint: {
    color: '#71717a',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 8,
    paddingHorizontal: 24,
    lineHeight: 16,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16,
  },
  playButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    paddingHorizontal: 20,
    paddingVertical: 11,
  },
  playButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  shuffleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  shuffleButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 9,
    gap: 12,
  },
  rowMissing: {
    opacity: 0.55,
  },
  rowTextBox: {
    flex: 1,
  },
  rowTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  rowTitleMissing: {
    color: '#d4d4d8',
  },
  rowSubtitle: {
    color: '#a1a1aa',
    fontSize: 12,
    marginTop: 2,
  },
  rowDuration: {
    color: '#71717a',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rowMenuButton: {
    width: 28,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  missingCover: {
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: '#27272a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingTop: 40,
  },
  emptyTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    marginTop: 12,
  },
  emptyDesc: {
    color: '#a1a1aa',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
    maxWidth: 300,
  },
  notFoundText: {
    color: '#a1a1aa',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 60,
  },
});
