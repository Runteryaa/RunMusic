import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { TrackArtwork } from './TrackArtwork';

interface PlaylistCoverProps {
  /** Listeye ait parça kimlikleri (ilk dört kapak gösterilir). */
  trackIds: string[];
  size: number;
  /** Varsayılan "Beğenilenler" listesi: boşken müzik notası yerine kalp. */
  isLiked?: boolean;
}

/**
 * Çalma listesi kapağı.
 *
 * Liste için ayrı kapak saklanmaz; ilk dört parçanın kapağı kolaj olarak
 * kullanılır. Böylece kalıcı kayıtta kapak verisi tutmak gerekmez ve parçaların
 * kapakları düzenlendiğinde liste kapağı da kendiliğinden güncellenir.
 */
export function PlaylistCover({ trackIds, size, isLiked }: PlaylistCoverProps) {
  const covers = trackIds.slice(0, 4);

  if (covers.length === 0) {
    return (
      <View
        style={[
          styles.empty,
          { width: size, height: size },
          isLiked && styles.emptyLiked,
        ]}>
        <Ionicons
          name={isLiked ? 'heart' : 'musical-notes'}
          size={size * 0.4}
          color={isLiked ? '#ef4444' : '#71717a'}
        />
      </View>
    );
  }

  if (covers.length === 1) {
    return <TrackArtwork trackId={covers[0]} size={size} borderRadius={12} />;
  }

  const cell = (size - 2) / 2;
  return (
    <View style={[styles.grid, { width: size, height: size }]}>
      {[0, 1, 2, 3].map((index) =>
        covers[index] ? (
          <TrackArtwork
            key={`${covers[index]}-${index}`}
            trackId={covers[index]}
            size={cell}
            borderRadius={2}
          />
        ) : (
          <View
            key={`empty-${index}`}
            style={[styles.cellEmpty, { width: cell, height: cell }]}
          />
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    borderRadius: 12,
    backgroundColor: '#27272a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyLiked: {
    backgroundColor: 'rgba(239, 68, 68, 0.14)',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderRadius: 12,
    overflow: 'hidden',
    gap: 1,
  },
  cellEmpty: {
    backgroundColor: '#27272a',
  },
});
