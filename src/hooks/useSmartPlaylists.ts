import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import { useStore } from '../store/useStore';
import { getTrackDisplayInfo } from '../services/trackDisplay';
import { getPlayCountsMap } from '../services/statsDatabase';
import {
  buildSmartPlaylists,
  type SmartPlaylist,
  type SmartTrackInput,
} from '../services/smartPlaylists';

/**
 * Otomatik çalma listelerini kütüphane + dinleme sayılarından üretir.
 *
 * Liste kimlikleri kalıcı kayda YAZILMAZ; her odaklanmada istatistik
 * veritabanından okunan sayılarla yeniden hesaplanır. Okuma tek sorgudur
 * (`getPlayCountsMap`), böylece büyük kütüphanelerde ekranı kilitlemez.
 *
 * `enabled: false` verildiğinde hiçbir sorgu yapılmaz (normal bir liste detayı
 * açıldığında dinleme verisini boşuna okumamak için).
 */
export function useSmartPlaylists(options: { enabled?: boolean } = {}): {
  playlists: SmartPlaylist[];
  isLoading: boolean;
} {
  const enabled = options.enabled ?? true;
  const library = useStore((state) => state.library);
  const metadataMap = useStore((state) => state.metadataMap);
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(enabled);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let isActive = true;
      setIsLoading(true);
      getPlayCountsMap()
        .then((counts) => {
          if (isActive) setPlayCounts(counts);
        })
        .catch(() => {})
        .finally(() => {
          if (isActive) setIsLoading(false);
        });
      return () => {
        isActive = false;
      };
    }, [enabled])
  );

  const tracks = useMemo<SmartTrackInput[]>(() => {
    if (!enabled) return [];
    return library.map((asset) => {
      const info = getTrackDisplayInfo(asset, metadataMap);
      return {
        id: asset.id,
        title: info.title,
        artist: info.artist,
        playCount: playCounts[asset.id] ?? 0,
      };
    });
  }, [enabled, library, metadataMap, playCounts]);

  const playlists = useMemo(
    () => (enabled ? buildSmartPlaylists(tracks) : []),
    [enabled, tracks]
  );

  return { playlists, isLoading };
}
