import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { TouchableOpacity } from '../ui/TouchableOpacity';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeStore } from '../../store/useThemeStore';
import { useStore } from '../../store/useStore';
import { useTranslation } from '../../services/i18n';
import {
  buildExportEntries,
  type PlaylistExportFormat,
} from '../../services/playlistExport';
import { sharePlaylistExport } from '../../services/playlistExportFile';

/**
 * Ayarlar → Bağlantılar → "Kütüphaneyi dışa aktar".
 *
 * Kütüphanedeki ŞARKILAR (dosya taraması + indirmeler) dışa aktarılır; indirme
 * geçmişi değil. Dosya TuneMyMusic / Soundiiz gibi araçlara yüklenerek başka
 * platformlara taşınabilir.
 */
export function LibraryExportSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const theme = useThemeStore((s) => s.theme);
  const { t } = useTranslation();

  const library = useStore((s) => s.library);
  const metadataMap = useStore((s) => s.metadataMap);

  const [format, setFormat] = useState<PlaylistExportFormat>('csv');
  const [busy, setBusy] = useState(false);

  const entries = useMemo(
    () => buildExportEntries(library, metadataMap),
    [library, metadataMap]
  );

  const formats: { id: PlaylistExportFormat; label: string; hint: string }[] = [
    {
      id: 'csv',
      label: t('connections.export_format_csv'),
      hint: t('connections.export_format_csv_hint'),
    },
    {
      id: 'txt',
      label: t('connections.export_format_txt'),
      hint: t('connections.export_format_txt_hint'),
    },
    {
      id: 'm3u8',
      label: t('connections.export_format_m3u8'),
      hint: t('connections.export_format_m3u8_hint'),
    },
  ];

  const handleExport = async () => {
    if (busy) return;
    if (entries.length === 0) {
      Alert.alert(t('connections.export_title'), t('connections.export_empty'));
      return;
    }
    setBusy(true);
    try {
      const result = await sharePlaylistExport(entries, format, t('connections.export_title'));
      if (result.shared) {
        onClose();
      } else {
        Alert.alert(
          t('connections.export_title'),
          t('connections.export_share_unavailable', { path: result.fileUri })
        );
      }
    } catch (err: any) {
      Alert.alert(t('connections.export_title'), err?.message || t('connections.export_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={[styles.headerIcon, { backgroundColor: `${theme.primary}22` }]}>
              <Ionicons name="share-outline" size={17} color={theme.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{t('connections.export_title')}</Text>
              <Text style={styles.subtitle}>
                {t('connections.export_count', { count: entries.length })}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={22} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <ScrollView style={{ maxHeight: 480 }} keyboardShouldPersistTaps="handled">
            <Text style={styles.hint}>{t('connections.export_hint')}</Text>

            {formats.map((option) => {
              const active = format === option.id;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[
                    styles.formatRow,
                    active && {
                      borderColor: theme.primary,
                      backgroundColor: `${theme.primary}14`,
                    },
                  ]}
                  activeOpacity={0.75}
                  onPress={() => setFormat(option.id)}>
                  <View style={[styles.radio, active && { borderColor: theme.primary }]}>
                    {active ? (
                      <View style={[styles.radioDot, { backgroundColor: theme.primary }]} />
                    ) : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.formatLabel}>{option.label}</Text>
                    <Text style={styles.formatHint}>{option.hint}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { backgroundColor: entries.length === 0 || busy ? '#3f3f46' : theme.primary },
              ]}
              activeOpacity={0.85}
              disabled={entries.length === 0 || busy}
              onPress={handleExport}>
              {busy ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <>
                  <Ionicons name="share-outline" size={17} color="#ffffff" />
                  <Text style={styles.primaryButtonText}>{t('connections.export_share')}</Text>
                </>
              )}
            </TouchableOpacity>

            {entries.length === 0 ? (
              <Text style={styles.emptyText}>{t('connections.export_empty')}</Text>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#18181b',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  handle: {
    alignSelf: 'center',
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#3f3f46',
    marginBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  headerIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: '#ffffff',
  },
  subtitle: {
    fontSize: 12,
    color: '#71717a',
    marginTop: 2,
  },
  hint: {
    fontSize: 13,
    color: '#a1a1aa',
    lineHeight: 19,
    marginBottom: 14,
  },
  formatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272a',
    backgroundColor: '#ffffff05',
    marginBottom: 8,
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#52525b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  formatLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  formatHint: {
    fontSize: 11,
    color: '#71717a',
    marginTop: 1,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 8,
    borderRadius: 12,
    paddingVertical: 13,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  emptyText: {
    fontSize: 12,
    color: '#a1a1aa',
    textAlign: 'center',
    marginTop: 10,
  },
});
