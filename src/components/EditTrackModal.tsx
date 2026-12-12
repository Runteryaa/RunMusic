import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { TouchableOpacity } from './ui/TouchableOpacity';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import TrackPlayer, { State } from 'react-native-track-player';
import { useStore, TrackMetadata } from '../store/useStore';
import { useThemeStore } from '../store/useThemeStore';
import {
  searchOnlineArtwork,
  OnlineArtworkResult,
} from '../services/artworkSearchService';
import { cleanDisplayTitle } from '../services/lyricsService';
import { isNetworkAvailable } from '../services/networkAwareFetch';
import { updateTrackMetadataInHistory } from '../services/statsDatabase';
import { isPlaceholderArtist } from '../services/displayNames';
import { getArtworkAsync } from '../../modules/audio-artwork/src';
import { useTranslation } from '../services/i18n';

let MusicWidgetModule: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  MusicWidgetModule = require('../../modules/music-widget/src/MusicWidgetModule').default;
} catch {
  // Ignored
}

export interface EditTrackTarget {
  id: string;
  uri?: string;
  title: string;
  artist: string;
  album?: string;
  artwork?: string | null;
  originalArtwork?: string | null;
}

/**
 * Seçilen kapağı KALICI bir yola taşır.
 *
 * NEDEN: kapak yalnızca uzak URL olarak kaydedilirse cihaz çevrimdışıyken,
 * bildirimde ve widget'ta kapak görünmüyordu; lrc.red bağlantısı değişirse de
 * kapak kayboluyordu. Galeriden seçilen kapak ise `ImagePicker`'ın **önbellek**
 * dizininde kalıyordu; Android önbelleği temizlediğinde (özellikle MIUI/HyperOS)
 * kullanıcının seçtiği kapak tamamen kayboluyordu. Bu yüzden her iki durum da
 * uygulamanın kalıcı belge dizinine kopyalanır.
 *
 * Taşıma başarısız olursa özgün adresle devam edilir — özellik sessizce bozulmaz.
 */
async function persistArtworkLocally(uri: string, trackId: string): Promise<string> {
  const baseDir = FileSystem.documentDirectory;
  if (!baseDir) return uri;

  const dir = `${baseDir}track-covers/`;
  // Zaten kalıcı konumda: her kaydetmede yeniden kopyalamaya gerek yok.
  if (uri.startsWith(dir)) return uri;

  const isRemote = /^https?:\/\//i.test(uri);
  const isLocalSource = /^(file|content):\/\//i.test(uri);
  if (!isRemote && !isLocalSource) return uri;

  try {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    const rawExt = (uri.split(/[?#]/)[0].split('.').pop() || 'jpg').toLowerCase();
    const ext = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : 'jpg';
    const safeId = trackId.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80) || 'cover';
    const target = `${dir}${safeId}.${ext}`;

    if (isRemote) {
      const result = await FileSystem.downloadAsync(uri, target);
      if (result.status >= 200 && result.status < 300 && result.uri) {
        return result.uri;
      }
      return uri;
    }

    // Galeri (content://) veya önbellekteki geçici dosya: kalıcı dizine kopyala.
    await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
    await FileSystem.copyAsync({ from: uri, to: target });
    const info = await FileSystem.getInfoAsync(target);
    if ((info as { exists?: boolean } | null)?.exists) return target;
  } catch (error) {
    console.warn('[EditTrackModal] kapak kalıcı dizine kopyalanamadı:', error);
  }
  return uri;
}

interface EditTrackModalProps {
  visible: boolean;
  track: EditTrackTarget | null;
  onClose: () => void;
  onSaved?: () => void;
}

export function EditTrackModal({
  visible,
  track,
  onClose,
  onSaved,
}: EditTrackModalProps) {
  const theme = useThemeStore((s) => s.theme);
  const { t, resolvedLanguage } = useTranslation();
  const metadataMap = useStore((s) => s.metadataMap);
  const artworkMap = useStore((s) => s.artworkMap);
  const setTrackMetadata = useStore((s) => s.setTrackMetadata);
  const resetTrackMetadata = useStore((s) => s.resetTrackMetadata);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [artworkUri, setArtworkUri] = useState<string | null>(null);

  // Online artwork search state
  const [isSearchingArtwork, setIsSearchingArtwork] = useState(false);
  const [onlineArtworkList, setOnlineArtworkList] = useState<OnlineArtworkResult[]>([]);
  const [showOnlineResults, setShowOnlineResults] = useState(false);

  const lastOpenedTrackIdRef = useRef<string | null>(null);
  /** Kaydetme, arka plan işleri sürerken yeniden tetiklenmesin. */
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible && track) {
      savingRef.current = false;
      if (lastOpenedTrackIdRef.current !== track.id) {
        lastOpenedTrackIdRef.current = track.id;
        const stored = metadataMap[track.id] || (track.uri ? metadataMap[track.uri] : undefined);
        const storedArt = artworkMap[track.id] || (track.uri ? artworkMap[track.uri] : undefined);

        // "Unknown Artist" gibi yer tutucular düzenleme alanına yazılmaz:
        // kullanıcı boş alanı gerçek sanatçı adıyla doldurur.
        const rawArtist = stored?.artist ?? track.artist ?? '';
        const initialArtist = isPlaceholderArtist(rawArtist) ? '' : rawArtist;
        const defaultTitle = cleanDisplayTitle(track.title ?? '', initialArtist);
        setTitle(stored?.title ?? defaultTitle);
        setArtist(initialArtist);
        setAlbum(stored?.album ?? track.album ?? '');
        setArtworkUri(stored?.artwork || storedArt || track.artwork || null);
        setShowOnlineResults(false);
        setOnlineArtworkList([]);
      }
    } else {
      lastOpenedTrackIdRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, track?.id, track?.uri]);

  if (!visible || !track) {
    return null;
  }

  // 1. Cihaz Galerisinden Seçme
  const handlePickFromGallery = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          t('edit_track.gallery_permission_title'),
          t('edit_track.gallery_permission_msg')
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setArtworkUri(result.assets[0].uri);
        setShowOnlineResults(false);
      }
    } catch (e) {
      console.warn('Image picker error:', e);
      Alert.alert(t('common.error'), t('edit_track.gallery_pick_error'));
    }
  };

  // 2. İnternetten Otomatik Kapak Bulma
  const handleSearchOnlineArtwork = async () => {
    const qTitle = title.trim() || track.title;
    const qArtist = artist.trim() || track.artist;

    if (!qTitle) {
      Alert.alert(t('common.info'), t('edit_track.search_title_required'));
      return;
    }

    // Çevrimdışıyken istek atmak yerine açıkça söyle: eskiden düğme yükleniyor
    // gibi kalıyor, ardından "kapak bulunamadı" deniyordu.
    if (!isNetworkAvailable()) {
      Alert.alert(t('common.info'), t('edit_track.offline_cover_search'));
      return;
    }

    setIsSearchingArtwork(true);
    setShowOnlineResults(true);
    try {
      const results = await searchOnlineArtwork(qTitle, qArtist);
      setOnlineArtworkList(results);
    } catch {
      setOnlineArtworkList([]);
    } finally {
      setIsSearchingArtwork(false);
    }
  };

  // 3. Varsayılan Kapağa Sıfırlama
  const handleResetArtwork = () => {
    setArtworkUri(track.originalArtwork || null);
    setShowOnlineResults(false);
  };

  // 4. Tüm Bilgileri Orijinale Sıfırlama
  const handleFullReset = () => {
    Alert.alert(
      t('edit_track.reset_confirm_title'),
      t('edit_track.reset_confirm_msg'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('edit_track.reset_btn'),
          style: 'destructive',
          onPress: async () => {
            let originalArt = track.originalArtwork || null;
            if (!originalArt && track.uri) {
              try {
                originalArt = await getArtworkAsync(track.uri, track.id);
              } catch {
                // Ignore
              }
            }
            resetTrackMetadata(track.id);
            if (track.uri && track.uri !== track.id) {
              resetTrackMetadata(track.uri);
            }
            if (originalArt) {
              useStore.getState().setArtwork(track.id, originalArt);
              if (track.uri && track.uri !== track.id) {
                useStore.getState().setArtwork(track.uri, originalArt);
              }
            }
            // Sıfırlama da geçmişe yansır: dinleme kayıtları orijinal metadata'ya döner.
            await updateTrackMetadataInHistory([track.id, track.uri], {
              title: track.title,
              artist: isPlaceholderArtist(track.artist) ? null : track.artist,
              album: track.album || null,
              artwork: originalArt || null,
            });
            await syncLivePlayback(track.id, {
              title: track.title,
              artist: track.artist,
              artwork: originalArt || undefined,
            });
            onSaved?.();
            onClose();
          },
        },
      ]
    );
  };

  // Çalan şarkı ve sistem bildirimlerini canlı güncelle
  const syncLivePlayback = async (
    trackId: string,
    updated: TrackMetadata
  ) => {
    try {
      const activeTrack = await TrackPlayer.getActiveTrack();
      const activeIndex = await TrackPlayer.getActiveTrackIndex();

      const isCurrentActive =
        activeTrack &&
        (activeTrack.id === trackId ||
          activeTrack.url === trackId ||
          (track.uri && (activeTrack.url === track.uri || activeTrack.id === track.uri)));

      if (isCurrentActive && typeof activeIndex === 'number') {
        const newTitle = updated.title || activeTrack.title || 'RunMusic';
        const newArtist = updated.artist || activeTrack.artist || 'RunMusic';
        const newArtwork = updated.artwork || activeTrack.artwork || undefined;

        // TrackPlayer bildirim ve medya oturumunu güncelle
        await TrackPlayer.updateMetadataForTrack(activeIndex, {
          title: newTitle,
          artist: newArtist,
          artwork: newArtwork,
          album: updated.album || undefined,
        });

        // Kapaktan dinamik tema türetimi aktifse temayı yenile
        if (newArtwork && typeof newArtwork === 'string') {
          useThemeStore.getState().updateThemeFromArtwork(newArtwork);
        }

        // Ana ekran widget'ını anında güncelle
        if (MusicWidgetModule && MusicWidgetModule.updateWidget) {
          const isPlaying = (await TrackPlayer.getPlaybackState()).state === State.Playing;
          MusicWidgetModule.updateWidget(
            newTitle,
            newArtist,
            newArtwork || null,
            isPlaying,
            theme.primary || '#212121'
          );
        }
      }
    } catch (e) {
      console.warn('Error syncing live playback metadata:', e);
    }
  };

  // 5. Kaydetme
  /**
   * Kaydetme anında kapanır, ağır işler arka planda sürer.
   *
   * NEDEN: eskiden kapak indirme (ağ), SQLite geçmişi ve sistem bildirimi
   * güncellemesi sırayla `await` ediliyordu. Uzak kapak seçildiğinde bu birkaç
   * saniye sürebiliyor, modal bu süre boyunca donuk kalıyor ve kullanıcı
   * iptal edemiyordu. Artık metadata **anında** yazılıp modal kapatılır;
   * kalan işler arka planda tamamlanır ve sonuç geldiğinde metadata güncellenir
   * (asla eski değere dönülmez: birleştiren `setTrackMetadata` kullanılır).
   */
  const handleSave = () => {
    if (savingRef.current) return;
    savingRef.current = true;

    const finalTitle = title.trim() || track.title;
    const finalArtist = artist.trim() || track.artist;
    const finalAlbum = album.trim();
    const chosenArtwork = artworkUri || undefined;

    const immediateMetadata: TrackMetadata = {
      title: finalTitle,
      artist: finalArtist,
      album: finalAlbum || undefined,
      artwork: chosenArtwork,
    };

    // 1) Kullanıcının gördüğü değişiklik anında kaydedilir.
    setTrackMetadata(track.id, immediateMetadata);
    if (track.uri && track.uri !== track.id) {
      setTrackMetadata(track.uri, immediateMetadata);
    }

    // 2) Modal hemen kapanır; bekleme hissi yok.
    onSaved?.();
    onClose();

    // 3) Ağ/SQLite/bildirim işleri arka planda tamamlanır.
    void (async () => {
      try {
        // Çevrimiçi seçilen kapak yerel dosyaya indirilir (çevrimdışı/bildirim
        // için). İndirme bitince yol güncellenir; başarısız olursa uzak URL kalır.
        const localArtwork = artworkUri
          ? await persistArtworkLocally(artworkUri, track.id)
          : undefined;
        const finalArtwork = localArtwork || chosenArtwork;
        const finalMetadata: TrackMetadata = {
          ...immediateMetadata,
          artwork: finalArtwork,
        };

        if (localArtwork && localArtwork !== chosenArtwork) {
          setTrackMetadata(track.id, finalMetadata);
          if (track.uri && track.uri !== track.id) {
            setTrackMetadata(track.uri, finalMetadata);
          }
        }

        /*
         * Dinleme geçmişi de yeni metadata'ya taşınır.
         *
         * Aksi halde kullanıcı sanatçıyı düzeltse bile istatistiklerde parça eski
         * (veya boş) sanatçıda kalıyordu. Yer tutucu sanatçı geçmişe yazılmaz;
         * `null` bırakılır ki "bilinmeyen sanatçı" grubu temiz kalsın.
         */
        await updateTrackMetadataInHistory([track.id, track.uri], {
          title: finalTitle,
          artist: isPlaceholderArtist(finalArtist) ? null : finalArtist,
          album: finalAlbum || null,
          artwork: finalArtwork || null,
        });

        await syncLivePlayback(track.id, finalMetadata);
      } catch (e) {
        console.warn('Error saving track metadata', e);
      }
    })();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalOverlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.modalBackdrop} />

        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{t('edit_track.title')}</Text>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={24} color="#a1a1aa" />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scrollBody}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {/* KAPAK GÖRSELİ BÖLÜMÜ */}
            <View style={styles.artworkSection}>
              <View style={styles.artworkPreviewContainer}>
                {artworkUri ? (
                  <Image
                    source={{ uri: artworkUri }}
                    style={styles.artworkPreview}
                    contentFit="cover"
                  />
                ) : (
                  <View style={[styles.artworkPreview, styles.artworkPlaceholder]}>
                    <Ionicons name="musical-notes" size={48} color="#71717a" />
                  </View>
                )}
              </View>

              {/* Kapak Düğmeleri */}
              <View style={styles.artworkActionButtonsRow}>
                <TouchableOpacity
                  style={[styles.artActionBtn, { backgroundColor: '#27272a' }]}
                  onPress={handlePickFromGallery}>
                  <Ionicons name="images-outline" size={16} color="#ffffff" style={{ marginRight: 6 }} />
                  <Text style={styles.artActionBtnText}>
                    {resolvedLanguage === 'tr' ? 'Galeriden' : 'Gallery'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.artActionBtn, { backgroundColor: theme.primary }]}
                  onPress={handleSearchOnlineArtwork}
                  disabled={isSearchingArtwork}>
                  {isSearchingArtwork ? (
                    <ActivityIndicator size="small" color="#ffffff" style={{ marginRight: 6 }} />
                  ) : (
                    <Ionicons name="globe-outline" size={16} color="#ffffff" style={{ marginRight: 6 }} />
                  )}
                  <Text style={styles.artActionBtnText}>
                    {resolvedLanguage === 'tr' ? 'Kapak Bul' : 'Find Cover'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.artActionBtn, { backgroundColor: '#27272a' }]}
                  onPress={handleResetArtwork}>
                  <Ionicons name="refresh-outline" size={16} color="#a1a1aa" style={{ marginRight: 4 }} />
                  <Text style={[styles.artActionBtnText, { color: '#a1a1aa' }]}>
                    {t('edit_track.reset_btn')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Çevrimiçi Arama Sonuçları Listesi */}
              {showOnlineResults && (
                <View style={styles.onlineResultsBox}>
                  <Text style={styles.onlineResultsTitle}>
                    {isSearchingArtwork
                      ? t('edit_track.searching_covers')
                      : onlineArtworkList.length > 0
                      ? t('edit_track.select_cover')
                      : t('edit_track.no_covers_found')}
                  </Text>

                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.onlineResultsScroll}>
                    {onlineArtworkList.map((item) => (
                      <TouchableOpacity
                        key={item.id}
                        style={[
                          styles.onlineResultItem,
                          artworkUri === item.artworkUrl && {
                            borderColor: theme.primary,
                            borderWidth: 2,
                          },
                        ]}
                        onPress={() => {
                          setArtworkUri(item.artworkUrl);
                          if (item.albumName && !album) {
                            setAlbum(item.albumName);
                          }
                        }}>
                        <Image
                          source={{ uri: item.thumbnailUrl }}
                          style={styles.onlineResultThumb}
                          contentFit="cover"
                        />
                        <Text
                          style={styles.onlineResultTrack}
                          numberOfLines={1}>
                          {item.trackName}
                        </Text>
                        <Text
                          style={styles.onlineResultArtist}
                          numberOfLines={1}>
                          {item.artistName}
                        </Text>
                        <Text style={styles.onlineResultSource}>
                          {item.source === 'lrc.red' ? 'lrc.red' : item.source === 'itunes' ? 'iTunes' : 'Genius'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              )}
            </View>

            {/* METİN ALANLARI */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t('edit_track.track_title')}</Text>
              <TextInput
                style={styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder={t('edit_track.enter_title_placeholder')}
                placeholderTextColor="#52525b"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t('edit_track.artist')}</Text>
              <TextInput
                style={styles.input}
                value={artist}
                onChangeText={setArtist}
                placeholder={t('edit_track.enter_artist_placeholder')}
                placeholderTextColor="#52525b"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t('edit_track.album')}</Text>
              <TextInput
                style={styles.input}
                value={album}
                onChangeText={setAlbum}
                placeholder={t('edit_track.enter_album_placeholder')}
                placeholderTextColor="#52525b"
              />
            </View>

            {/* TÜMÜNÜ SIFIRLA SEÇENEĞİ */}
            {metadataMap[track.id] && (
              <TouchableOpacity
                style={styles.fullResetBtn}
                onPress={handleFullReset}>
                <Ionicons name="trash-outline" size={16} color="#ef4444" style={{ marginRight: 6 }} />
                <Text style={styles.fullResetText}>{t('edit_track.reset_to_original')}</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          {/* FOOTER ACTIONS */}
          <View style={styles.modalFooter}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}>
              <Text style={styles.cancelBtnText}>{t('edit_track.cancel')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: theme.primary }]}
              onPress={handleSave}>
              <Text style={styles.saveBtnText}>{t('edit_track.save')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  modalCard: {
    width: '100%',
    maxHeight: '90%',
    backgroundColor: '#18181b',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 25,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#27272a',
  },
  modalTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  scrollBody: {
    maxHeight: 460,
  },
  scrollContent: {
    padding: 20,
  },
  artworkSection: {
    alignItems: 'center',
    marginBottom: 20,
  },
  artworkPreviewContainer: {
    width: 130,
    height: 130,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#27272a',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },
  artworkPreview: {
    width: '100%',
    height: '100%',
  },
  artworkPlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  artworkActionButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  artActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  artActionBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  onlineResultsBox: {
    width: '100%',
    marginTop: 14,
    padding: 12,
    backgroundColor: '#202024',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2e2e33',
  },
  onlineResultsTitle: {
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 10,
  },
  onlineResultsScroll: {
    gap: 10,
  },
  onlineResultItem: {
    width: 76,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
  },
  onlineResultThumb: {
    width: 74,
    height: 74,
    borderRadius: 7,
    backgroundColor: '#27272a',
  },
  onlineResultArtist: {
    color: '#a1a1aa',
    fontSize: 10,
    marginTop: 1,
    textAlign: 'center',
  },
  onlineResultSource: {
    color: '#71717a',
    fontSize: 9,
    marginTop: 1,
    marginBottom: 4,
    textAlign: 'center',
  },
  onlineResultTrack: {
    color: '#e4e4e7',
    fontSize: 10,
    fontWeight: '600',
    marginTop: 4,
    textAlign: 'center',
  },
  inputGroup: {
    marginBottom: 16,
  },
  inputLabel: {
    color: '#a1a1aa',
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#27272a',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: '#ffffff',
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#3f3f46',
  },
  fullResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    marginTop: 4,
    marginBottom: 6,
  },
  fullResetText: {
    color: '#ef4444',
    fontSize: 13,
    fontWeight: '600',
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#27272a',
    gap: 10,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  cancelBtnText: {
    color: '#a1a1aa',
    fontSize: 14,
    fontWeight: '600',
  },
  saveBtn: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 10,
  },
  saveBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
