import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';

/** Tek bir eylem bölgesinin genişliği (px). İki bölgeli sağ kaydırma 2 katı olur. */
const SEGMENT_WIDTH = 132;
/** Tek bölgeli (soldan sağa) eylemin tetiklenme eşiği. */
const LEFT_ARM = 110;
/** Sağ kaydırma: ilk bölgenin (hızlı ekleme) tetiklenme eşiği. */
const PRIMARY_ARM = 84;
/** Sağ kaydırma: ikinci bölgenin (seçici) tetiklenme eşiği — sona kadar çekmek gerekir. */
const SECONDARY_ARM = 208;

const DIM_COLOR = 'rgba(39, 39, 42, 0.96)';

export interface SwipeAction {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  /** İkinci satırda gösterilen küçük açıklama (ör. hedef liste adı). */
  sublabel?: string;
  /** Parça bu eylem için "zaten yapılmış" durumdaysa vurgu rengi. */
  onPress: () => void;
}

interface SwipeActionRowProps {
  children: React.ReactNode;
  /** Kaydırma kapalıyken (çoklu seçim) satır normal davranır. */
  enabled?: boolean;
  accentColor: string;
  /** Sağa kaydırınca açılan tek eylem (ör. "sıraya ekle"). */
  leftAction?: SwipeAction;
  /**
   * Soldan sağa kaydırınca açılan iki bölgeli eylem.
   * `primary` ilk bölge (kısa çekiş), `secondary` sonuna kadar çekiş.
   */
  rightPrimaryAction?: SwipeAction;
  rightSecondaryAction?: SwipeAction;
}

/**
 * İki aşamalı kaydırma satırı.
 *
 * NEDEN: `Swipeable` yalnızca "açıldı/kapandı" bilgisini verdiği için aynı
 * kaydırmanın mesafesine göre farklı eylem çalıştırmak mümkün değildi.
 * Bu bileşen sürüklemeyi piksel piksel izler ve sağ taraftaki eylem alanını
 * iki bölgeye ayırır:
 *
 *   [ 2. bölge: liste seç ] [ 1. bölge: son listeye ekle ]
 *   ← sonuna kadar çek →      ← kısa çekiş →
 *
 * Kullanıcı ilk bölgede bırakırsa parça en son kullanılan listeye eklenir;
 * sonuna kadar çekip bırakırsa çalma listesi seçicisi açılır. Bırakılan
 * noktaya göre hangi bölgenin seçili olduğu renkle gösterilir.
 */
export function SwipeActionRow({
  children,
  enabled = true,
  accentColor,
  leftAction,
  rightPrimaryAction,
  rightSecondaryAction,
}: SwipeActionRowProps) {
  const translateX = useSharedValue(0);
  const hasSecondary = !!rightSecondaryAction;
  const rightWidth = hasSecondary ? SEGMENT_WIDTH * 2 : SEGMENT_WIDTH;

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .activeOffsetX([-14, 14])
        .failOffsetY([-16, 16])
        .runOnJS(true)
        .onUpdate((event) => {
          // Sağda en fazla iki bölgenin tamamı açılır; solda tek bölge.
          const next = Math.max(-rightWidth, Math.min(SEGMENT_WIDTH, event.translationX));
          translateX.value = next;
        })
        .onEnd(() => {
          const dx = translateX.value;
          if (dx > 0) {
            if (leftAction && dx >= LEFT_ARM) leftAction.onPress();
          } else if (dx < 0) {
            const pull = -dx;
            if (rightSecondaryAction && pull >= SECONDARY_ARM) {
              rightSecondaryAction.onPress();
            } else if (rightPrimaryAction && pull >= PRIMARY_ARM) {
              rightPrimaryAction.onPress();
            }
          }
          translateX.value = withTiming(0, { duration: 170 });
        })
        .onFinalize(() => {
          // İptal edilen (dikey kaydırmaya dönen) harekette de satır toparlanır.
          translateX.value = withTiming(0, { duration: 170 });
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, rightWidth, leftAction, rightPrimaryAction, rightSecondaryAction]
  );

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  /**
   * Sol ve sağ eylem katmanları dar ekranlarda üst üste binebilir. Yalnızca
   * sürüklenen yöndeki katman görünür kalır; kart zaten üstlerini örttüğü
   * için geçiş fark edilmez.
   */
  const rightLayerStyle = useAnimatedStyle(() => ({
    opacity: translateX.value <= 0 ? 1 : 0,
  }));
  const leftLayerStyle = useAnimatedStyle(() => ({
    opacity: translateX.value >= 0 ? 1 : 0,
  }));

  /** Bölge vurgusu: seçili bölge tema rengine döner, diğeri sönük kalır. */
  const primaryZoneStyle = useAnimatedStyle(() => {
    const pull = -translateX.value;
    const active = pull >= PRIMARY_ARM && (!hasSecondary || pull < SECONDARY_ARM);
    return {
      backgroundColor: interpolateColor(active ? 1 : 0, [0, 1], [DIM_COLOR, accentColor]),
    };
  });

  const secondaryZoneStyle = useAnimatedStyle(() => {
    const pull = -translateX.value;
    const active = hasSecondary && pull >= SECONDARY_ARM;
    return {
      backgroundColor: interpolateColor(active ? 1 : 0, [0, 1], [DIM_COLOR, accentColor]),
    };
  });

  const renderZone = (action: SwipeAction, style: object, showDivider = false) => (
    <Animated.View style={[styles.zone, style, showDivider && styles.zoneDivider]}>
      <Ionicons name={action.icon} size={18} color="#ffffff" />
      <Text style={styles.zoneLabel} numberOfLines={1}>
        {action.label}
      </Text>
      {!!action.sublabel && (
        <Text style={styles.zoneSub} numberOfLines={1}>
          {action.sublabel}
        </Text>
      )}
    </Animated.View>
  );

  return (
    <View style={styles.container}>
      {rightPrimaryAction || rightSecondaryAction ? (
        <Animated.View
          style={[styles.actionLayer, styles.rightLayer, rightLayerStyle, { width: rightWidth }]}>
          {rightSecondaryAction ? renderZone(rightSecondaryAction, secondaryZoneStyle) : null}
          {rightPrimaryAction
            ? renderZone(rightPrimaryAction, primaryZoneStyle, hasSecondary)
            : null}
        </Animated.View>
      ) : null}

      {leftAction ? (
        <Animated.View
          style={[styles.actionLayer, styles.leftLayer, leftLayerStyle, { width: SEGMENT_WIDTH }]}>
          <View style={[styles.zone, { backgroundColor: accentColor }]}>
            <Ionicons name={leftAction.icon} size={19} color="#ffffff" />
            <Text style={styles.zoneLabel} numberOfLines={1}>
              {leftAction.label}
            </Text>
          </View>
        </Animated.View>
      ) : null}

      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.content, contentStyle]}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    overflow: 'hidden',
  },
  actionLayer: {
    position: 'absolute',
    top: 0,
    bottom: 8,
    flexDirection: 'row',
    borderRadius: 14,
    overflow: 'hidden',
    // Eylem katmanı her zaman içeriğin ALTINDA kalır. Android'de `zIndex`
    // tek başına yetmediği için `elevation` de verilir; içerik katmanı
    // opak olduğu sürece arkadaki eylemler görünmez.
    zIndex: 0,
    elevation: 0,
  },
  rightLayer: {
    right: 0,
    justifyContent: 'flex-end',
  },
  leftLayer: {
    left: 0,
    justifyContent: 'flex-start',
  },
  zone: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    gap: 1,
  },
  zoneDivider: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: 'rgba(0, 0, 0, 0.4)',
  },
  zoneLabel: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  zoneSub: {
    color: 'rgba(255, 255, 255, 0.82)',
    fontSize: 10,
    fontWeight: '600',
  },
  content: {
    // Satırın kendi arka planı opak olmalı; aksi halde kaydırma sırasında
    // açılan eylem katmanı yarı saydam satırın arkasından görünür.
    backgroundColor: 'transparent',
    zIndex: 1,
    elevation: 1,
  },
});
