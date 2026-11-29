import { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TouchableOpacity } from './ui/TouchableOpacity';
import { useStore } from '../store/useStore';
import { useThemeStore } from '../store/useThemeStore';
import { useTranslation } from '../services/i18n';
import { MAX_PLAYLISTS, playlistTrackCount } from '../services/playlists';
import { PlaylistCover } from './PlaylistCover';

interface AddToPlaylistModalProps {
  visible: boolean;
  /** Listeye eklenecek parçaların kütüphane kimlikleri. */
  trackIds: string[];
  /** Modal başlığında gösterilecek parça adı (isteğe bağlı). */
  trackTitle?: string;
  onClose: () => void;
}

/**
 * "Çalma listesine ekle" sayfası.
 *
 * Hem kütüphane satır menüsünden hem oynatıcı seçeneklerinden aynı bileşen
 * açılır. Liste seçilince parçalar eklenir ve satırda onay işareti görünür;
 * modal açık kalır ki kullanıcı aynı parçayı birden fazla listeye ekleyebilsin.
 */
export function AddToPlaylistModal({
  visible,
  trackIds,
  trackTitle,
  onClose,
}: AddToPlaylistModalProps) {
  const { t } = useTranslation();
  const theme = useThemeStore((state) => state.theme);
  const insets = useSafeAreaInsets();
  const playlists = useStore((state) => state.playlists);
  const createPlaylist = useStore((state) => state.createPlaylist);
  const addTracksToPlaylist = useStore((state) => state.addTracksToPlaylist);
  const removeTracksFromPlaylist = useStore((state) => state.removeTracksFromPlaylist);

  const [newName, setNewName] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [statusIsError, setStatusIsError] = useState(false);
  const [lastToggledId, setLastToggledId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setNewName('');
    setStatus(null);
    setStatusIsError(false);
    setLastToggledId(null);
  }, [visible]);

  const uniqueTrackIds = useMemo(
    () => Array.from(new Set((trackIds || []).filter((id) => typeof id === 'string' && id.trim()))),
    [trackIds]
  );

  /**
   * Satıra dokunmak açma/kapama gibidir: parça(lar) listede yoksa eklenir,
   * tamamı listedeyse çıkarılır. Böylece seçicide yanlışlıkla eklenen şarkı
   * aynı yerden geri alınabilir.
   */
  const handlePick = (playlistId: string) => {
    if (uniqueTrackIds.length === 0) return;
    const playlist = playlists.find((entry) => entry.id === playlistId);
    if (!playlist) return;
    setLastToggledId(playlistId);
    setStatusIsError(false);

    const allIn = uniqueTrackIds.every((id) => playlist.trackIds.includes(id));
    if (allIn) {
      const removed = removeTracksFromPlaylist(playlistId, uniqueTrackIds);
      setStatus(t('playlists.removed_count', { count: String(removed) }));
      return;
    }

    const added = addTracksToPlaylist(playlistId, uniqueTrackIds);
    if (added === 0) {
      setStatus(t('playlists.already_added'));
    } else {
      setStatus(t('playlists.added_count', { count: String(added) }));
    }
  };

  const handleCreate = () => {
    if (uniqueTrackIds.length === 0) return;
    if (playlists.length >= MAX_PLAYLISTS) {
      setStatusIsError(true);
      setStatus(t('playlists.limit_reached', { count: String(MAX_PLAYLISTS) }));
      return;
    }
    const id = createPlaylist(newName);
    if (!id) {
      setStatusIsError(true);
      setStatus(t('playlists.name_required'));
      return;
    }
    addTracksToPlaylist(id, uniqueTrackIds);
    setNewName('');
    setStatusIsError(false);
    setStatus(t('playlists.created_and_added'));
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={onClose}>
          <TouchableOpacity
            activeOpacity={1}
            style={[
              styles.sheet,
              { borderColor: theme.border, paddingBottom: Math.max(insets.bottom, 16) },
            ]}
            onPress={(event) => event.stopPropagation()}>
            <View style={styles.header}>
              <View style={styles.headerTextBox}>
                <Text style={styles.title}>{t('playlists.add_to_playlist_title')}</Text>
                {!!trackTitle && (
                  <Text style={styles.subtitle} numberOfLines={1}>
                    {trackTitle}
                  </Text>
                )}
              </View>
              <TouchableOpacity
                style={styles.closeButton}
                onPress={onClose}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Ionicons name="close" size={20} color="rgba(255,255,255,0.7)" />
              </TouchableOpacity>
            </View>

            <Text style={styles.hintText}>{t('playlists.toggle_hint')}</Text>

            <View style={[styles.createRow, { borderColor: theme.border }]}>
              <TextInput
                style={styles.input}
                value={newName}
                onChangeText={(text) => {
                  setNewName(text);
                  if (statusIsError) {
                    setStatus(null);
                    setStatusIsError(false);
                  }
                }}
                placeholder={t('playlists.name_placeholder')}
                placeholderTextColor="#71717a"
                maxLength={60}
                returnKeyType="done"
                onSubmitEditing={handleCreate}
              />
              <TouchableOpacity
                style={[
                  styles.createButton,
                  {
                    backgroundColor: newName.trim() ? theme.primary : 'rgba(255,255,255,0.08)',
                  },
                ]}
                onPress={handleCreate}
                disabled={!newName.trim()}>
                <Ionicons
                  name="add"
                  size={20}
                  color={newName.trim() ? '#000000' : '#71717a'}
                />
                <Text
                  style={[
                    styles.createButtonText,
                    { color: newName.trim() ? '#000000' : '#71717a' },
                  ]}>
                  {t('playlists.create')}
                </Text>
              </TouchableOpacity>
            </View>

            {!!status && (
              <Text
                style={[
                  styles.statusText,
                  { color: statusIsError ? '#ef4444' : '#10b981' },
                ]}>
                {status}
              </Text>
            )}

            {playlists.length === 0 ? (
              <Text style={styles.emptyText}>{t('playlists.empty_desc')}</Text>
            ) : (
              <ScrollView
                style={styles.list}
                contentContainerStyle={styles.listContent}
                keyboardShouldPersistTaps="handled">
                {playlists.map((playlist) => {
                  const allIn =
                    uniqueTrackIds.length > 0 &&
                    uniqueTrackIds.every((id) => playlist.trackIds.includes(id));
                  const justToggled = lastToggledId === playlist.id;
                  return (
                    <TouchableOpacity
                      key={playlist.id}
                      style={[
                        styles.row,
                        { borderColor: theme.border },
                        allIn && { backgroundColor: `${theme.primary}12` },
                        justToggled && { backgroundColor: `${theme.primary}24` },
                      ]}
                      onPress={() => handlePick(playlist.id)}>
                      <PlaylistCover
                        trackIds={playlist.trackIds}
                        size={44}
                        isLiked={playlist.isLiked}
                      />
                      <View style={styles.rowTextBox}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {playlist.name}
                        </Text>
                        <Text style={styles.rowSubtitle}>
                          {t('playlists.song_count', {
                            count: String(playlistTrackCount(playlist)),
                          })}
                        </Text>
                      </View>
                      <Ionicons
                        name={allIn ? 'checkmark-circle' : 'add-circle-outline'}
                        size={24}
                        color={allIn ? '#10b981' : theme.primary}
                      />
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            )}
            </TouchableOpacity>
        </TouchableOpacity>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  sheet: {
    maxHeight: '82%',
    flexShrink: 1,
    backgroundColor: '#18181b',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 16,
    paddingHorizontal: 18,
  },
  hintText: {
    color: '#71717a',
    fontSize: 12,
    marginBottom: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  headerTextBox: {
    flex: 1,
  },
  title: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    color: '#a1a1aa',
    fontSize: 13,
    marginTop: 2,
  },
  closeButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 4,
    marginBottom: 8,
  },
  input: {
    flex: 1,
    color: '#ffffff',
    fontSize: 15,
    paddingVertical: 8,
  },
  createButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  createButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusText: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  list: {
    flexGrow: 0,
    flexShrink: 1,
  },
  listContent: {
    paddingBottom: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    gap: 12,
  },
  coverPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#27272a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextBox: {
    flex: 1,
  },
  rowTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  rowSubtitle: {
    color: '#a1a1aa',
    fontSize: 12,
    marginTop: 2,
  },
  emptyText: {
    color: '#a1a1aa',
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
});
