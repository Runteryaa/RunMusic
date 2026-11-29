import { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TouchableOpacity } from '../components/ui/TouchableOpacity';
import { PlaylistCover } from '../components/PlaylistCover';
import { useStore } from '../store/useStore';
import { useThemeStore } from '../store/useThemeStore';
import { useTranslation } from '../services/i18n';
import {
  MAX_PLAYLISTS,
  playlistTrackCount,
  type Playlist,
} from '../services/playlists';

export default function PlaylistsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const theme = useThemeStore((state) => state.theme);
  const playlists = useStore((state) => state.playlists);
  const createPlaylist = useStore((state) => state.createPlaylist);
  const renamePlaylist = useStore((state) => state.renamePlaylist);
  const deletePlaylist = useStore((state) => state.deletePlaylist);

  const [isNameModalOpen, setIsNameModalOpen] = useState(false);
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  const openCreate = useCallback(() => {
    if (playlists.length >= MAX_PLAYLISTS) {
      Alert.alert(
        t('playlists.limit_title'),
        t('playlists.limit_reached', { count: String(MAX_PLAYLISTS) })
      );
      return;
    }
    setEditingPlaylistId(null);
    setDraftName('');
    setNameError(null);
    setIsNameModalOpen(true);
  }, [playlists.length, t]);

  const openRename = useCallback(
    (playlist: Playlist) => {
      setEditingPlaylistId(playlist.id);
      setDraftName(playlist.name);
      setNameError(null);
      setIsNameModalOpen(true);
    },
    []
  );

  const confirmName = useCallback(() => {
    if (editingPlaylistId) {
      const ok = renamePlaylist(editingPlaylistId, draftName);
      if (!ok) {
        setNameError(t('playlists.name_required'));
        return;
      }
    } else {
      const id = createPlaylist(draftName);
      if (!id) {
        setNameError(t('playlists.name_required'));
        return;
      }
    }
    setIsNameModalOpen(false);
    setEditingPlaylistId(null);
    setDraftName('');
    setNameError(null);
  }, [createPlaylist, draftName, editingPlaylistId, renamePlaylist, t]);

  const confirmDelete = useCallback(
    (playlist: Playlist) => {
      Alert.alert(
        t('playlists.delete_confirm_title'),
        t('playlists.delete_confirm_msg', { name: playlist.name }),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('common.delete'),
            style: 'destructive',
            onPress: () => deletePlaylist(playlist.id),
          },
        ]
      );
    },
    [deletePlaylist, t]
  );

  const openPlaylistMenu = useCallback(
    (playlist: Playlist) => {
      const buttons: Parameters<typeof Alert.alert>[2] = [
        { text: t('playlists.rename'), onPress: () => openRename(playlist) },
      ];
      // Varsayılan "Beğenilenler" listesi silinemez (oynatıcıdaki kalp buna
      // bağlı ve her açılışta yeniden oluşturulurdu).
      if (!playlist.isLiked) {
        buttons.push({
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => confirmDelete(playlist),
        });
      }
      buttons.push({ text: t('common.cancel'), style: 'cancel' });
      Alert.alert(playlist.name, undefined, buttons);
    },
    [confirmDelete, openRename, t]
  );

  const renderItem = useCallback(
    ({ item }: { item: Playlist }) => {
      const count = playlistTrackCount(item);
      return (
        <TouchableOpacity
          style={[styles.card, { borderColor: theme.border }]}
          onPress={() =>
            router.push({ pathname: '/playlist', params: { id: item.id } })
          }
          onLongPress={() => openPlaylistMenu(item)}
          delayLongPress={350}>
          <PlaylistCover trackIds={item.trackIds} size={64} isLiked={item.isLiked} />
          <View style={styles.cardTextBox}>
            <View style={styles.cardTitleRow}>
              {item.isLiked && (
                <Ionicons name="heart" size={13} color="#ef4444" style={styles.cardTitleHeart} />
              )}
              <Text style={styles.cardTitle} numberOfLines={1}>
                {item.name}
              </Text>
            </View>
            <Text style={styles.cardSubtitle}>
              {t('playlists.song_count', { count: String(count) })}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.cardMenuButton}
            onPress={() => openPlaylistMenu(item)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="ellipsis-vertical" size={18} color="#71717a" />
          </TouchableOpacity>
          <Ionicons name="chevron-forward" size={18} color="#52525b" />
        </TouchableOpacity>
      );
    },
    [openPlaylistMenu, router, t, theme.border]
  );

  const listHeader = useMemo(
    () => (
      <View style={styles.header}>
        <View style={styles.headerTextBox}>
          <Text style={styles.headerTitle}>{t('playlists.title')}</Text>
          <Text style={styles.headerSubtitle}>
            {t('playlists.playlist_count', { count: String(playlists.length) })}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.headerAddButton, { backgroundColor: theme.primary }]}
          onPress={openCreate}
          accessibilityLabel={t('playlists.create')}>
          <Ionicons name="add" size={22} color="#000000" />
        </TouchableOpacity>
      </View>
    ),
    [openCreate, playlists.length, t, theme.primary]
  );

  const listEmpty = useMemo(
    () => (
      <View style={styles.emptyBox}>
        <View style={[styles.emptyIconBox, { backgroundColor: `${theme.primary}1f` }]}>
          <Ionicons name="list" size={34} color={theme.primary} />
        </View>
        <Text style={styles.emptyTitle}>{t('playlists.empty_title')}</Text>
        <Text style={styles.emptyDesc}>{t('playlists.empty_desc')}</Text>
        <TouchableOpacity
          style={[styles.emptyButton, { backgroundColor: theme.primary }]}
          onPress={openCreate}>
          <Ionicons name="add" size={18} color="#000000" />
          <Text style={styles.emptyButtonText}>{t('playlists.create')}</Text>
        </TouchableOpacity>
      </View>
    ),
    [openCreate, t, theme.primary]
  );

  return (
    <View style={styles.container}>
      <FlashList
        data={playlists}
        keyExtractor={(item) => `playlist-${item.id}`}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingBottom: Math.max(insets.bottom, 16) + 110,
        }}
        showsVerticalScrollIndicator={false}
      />

      <Modal
        visible={isNameModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsNameModalOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setIsNameModalOpen(false)}
          />
          <View style={[styles.modalCard, { borderColor: theme.border }]}>
            <Text style={styles.modalTitle}>
              {editingPlaylistId ? t('playlists.rename_title') : t('playlists.create_title')}
            </Text>
            <TextInput
              style={[styles.modalInput, { borderColor: theme.border }]}
              value={draftName}
              onChangeText={(text) => {
                setDraftName(text);
                if (nameError) setNameError(null);
              }}
              placeholder={t('playlists.name_placeholder')}
              placeholderTextColor="#71717a"
              maxLength={60}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={confirmName}
            />
            {!!nameError && <Text style={styles.modalError}>{nameError}</Text>}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => setIsNameModalOpen(false)}>
                <Text style={styles.modalCancelText}>{t('common.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalConfirm, { backgroundColor: theme.primary }]}
                onPress={confirmName}>
                <Text style={styles.modalConfirmText}>
                  {editingPlaylistId ? t('playlists.rename') : t('playlists.create')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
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
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 16,
  },
  headerTextBox: {
    flex: 1,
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
  headerAddButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: '#18181b',
  },
  cardTextBox: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  cardMenuButton: {
    width: 32,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 2,
  },
  cardTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardTitleHeart: {
    marginRight: 5,
  },
  cardSubtitle: {
    color: '#a1a1aa',
    fontSize: 12,
    marginTop: 3,
  },
  emptyBox: {
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingTop: 48,
  },
  emptyIconBox: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyDesc: {
    color: '#a1a1aa',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
    maxWidth: 280,
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 11,
    marginTop: 20,
  },
  emptyButtonText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: '#18181b',
    padding: 20,
  },
  modalTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 14,
  },
  modalInput: {
    color: '#ffffff',
    fontSize: 15,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  modalError: {
    color: '#ef4444',
    fontSize: 12,
    marginTop: 8,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  modalCancel: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  modalCancelText: {
    color: '#a1a1aa',
    fontSize: 14,
    fontWeight: '600',
  },
  modalConfirm: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  modalConfirmText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '700',
  },
});
