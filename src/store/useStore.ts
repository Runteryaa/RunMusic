import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as MediaLibrary from 'expo-media-library/legacy';
import { RepeatMode } from 'react-native-track-player';
import {
  LyricsResult,
  getLyricsCacheKeys,
  normalizeLyricsSourcePreference,
  type LyricsSourcePreference,
} from '../services/lyricsService';
import type { SortOption } from '../services/librarySort';
import {
  DEFAULT_WRAPPED_PREFERENCES,
  normalizeWrappedPreferences,
  type WrappedPreferences,
} from '../services/wrappedStats';
import {
  DEFAULT_AUDIO_EFFECTS,
  normalizeAudioEffects,
  type AudioEffectsSettings,
} from '../services/audioEffectsSettings';
import { STORE_STORAGE_KEY, resilientStorage } from '../services/persistStorage';
import {
  findLyricsInCache,
  normalizeLyricsCache,
  normalizeLyricsOffsetValue,
  normalizeLyricsOffsets,
  resetLegacyUnplayableMarks,
  resolveDynamicColorPreference,
  type LyricsCacheEntry,
} from '../services/persistSanitize';
import {
  clearLyricsCacheDB,
  importLegacyLyricsOnce,
  loadLyricsCache,
  loadLyricsOffsets,
  saveLyricsEntry,
  scheduleLyricsOffsetsSave,
} from '../services/lyricsStore';
import {
  MAX_PLAYLISTS,
  addTracks,
  createPlaylistRecord,
  ensureLikedPlaylist,
  likedPlaylistName,
  makePlaylistId,
  moveTrack,
  normalizePlaylistName,
  normalizePlaylists,
  removeTrack,
  removeTracks,
  type Playlist,
} from '../services/playlists';

export interface FilterSettings {
  minLengthSec: number | null;
  maxLengthSec: number | null;
  minSizeMB: number | null;
  maxSizeMB: number | null;
}

/** Şarkı sözü kaynağı tercihi, tanımı lyricsService'te (native'siz modül). */
export type { LyricsSourcePreference };

export type AppLanguage = 'system' | 'en' | 'tr';

/**
 * Varsayılan oynatma modu seçenekleri.
 *
 * `queueMath.PlaybackMode` ile aynı kümedir; store native'siz kalsın diye burada
 * ayrıca tanımlanır (tip yalnızca dört sabit metinden oluşur).
 */
export type DefaultPlaybackMode = 'repeat-all' | 'shuffle' | 'smart' | 'repeat-one';

export const DEFAULT_PLAYBACK_MODES: readonly DefaultPlaybackMode[] = [
  'repeat-all',
  'shuffle',
  'smart',
  'repeat-one',
];

/**
 * Kullanıcı tercihleri (Ayarlar ekranı).
 *
 * `settings`'ten ayrı tutulur: `settings` kitaplık TARAMASINI filtreler,
 * `preferences` ise uygulamanın davranışını/görünümünü yönetir.
 */
export interface AppPreferences {
  /** Uygulama dili tercihi ('system' | 'en' | 'tr'). */
  appLanguage: AppLanguage;
  /** Kitaplık açılışındaki sıralama. */
  defaultSortOption: SortOption;
  /**
   * Açılışta son kuyruk ve konum geri yüklensin mi. Kapatılırsa yalnızca son
   * parça yüklenir (daha hafif).
   */
  restoreQueueOnLaunch: boolean;
  /**
   * Uygulama son kullanılanlardan kaydırılıp kapatıldığında müzik çalmaya
   * devam etsin mi (native `appKilledPlaybackBehavior`).
   */
  keepPlayingWhenAppKilled: boolean;
  /** Parça çalınca sözler otomatik aransın mı. Kapalıysa yalnızca kayıtlı sözler kullanılır. */
  autoFetchLyrics: boolean;
  /** Çevrimiçi söz ararken kaynak sırası. */
  lyricsSourcePreference: LyricsSourcePreference;
  /** Player açıldığında doğrudan sözler görünümüyle başlasın mı. */
  openPlayerWithLyrics: boolean;
  /** Tema renkleri albüm kapağından türetilsin mi (kapalıysa sabit tema). */
  dynamicColorFromArtwork: boolean;
  /** Dinamik renk kapalıyken veya kapak yokken kullanılacak hazır tema vurgu rengi (hex kodu). */
  presetThemeColor: string;
  /** Bazı animasyonları (duraklatma ölçeği, söz geçişi) kapatır. */
  reduceMotion: boolean;
  /** Reklam izlenerek veya varsayılan olarak açılmış hazır tema renkleri (hex kodları). */
  unlockedThemes: string[];
  /** Reklam izlenerek albüm kapağından dinamik renk türetme özelliği açıldı mı. */
  isDynamicColorUnlocked: boolean;
  /** Oynatıcıdaki dinamik renk tanıtım kartı kullanıcı tarafından kapatıldı mı. */
  hasDismissedDynamicColorBanner: boolean;
  /** Gizli geliştirici modu: Tüm reklamları kapatır ve kilitleri kaldırır. */
  isDevModeActive: boolean;
  /**
   * Uygulama açılışında geçerli olacak oynatma modu. Oynatıcıdaki mod
   * düğmesinde **bu mod nötr** görünür (cam/glaş arka plan yok); kullanıcı
   * başka bir moda geçtiğinde düğme vurgulanır.
   * Varsayılan: `repeat-all` (Tümünü tekrarla).
   */
  defaultPlaybackMode: DefaultPlaybackMode;
  /** Kütüphaneden doğrudan yeni bir şarkı seçildiğinde önceden sıraya eklenmiş şarkıları temizler (varsayılan: false). */
  clearQueueOnTrackSelect: boolean;
  /** Kayan kuyruk tampon hedefi (varsayılan: 20). */
  queueBufferTarget: number;
  /** Kütüphaneden yeni parça tamamlama eşiği (varsayılan: 10). */
  queueReplenishThreshold: number;
  /**
   * Kuyruk eksildiğinde otomatik olarak kütüphaneden yeni parça eklensin mi
   * (varsayılan: true). Kapalıyken kuyruk yalnızca elle eklenen parçalarla ve
   * seçilen bağlamın ilk penceresiyle sınırlı kalır.
   */
  autoAddToQueue: boolean;
  /**
   * Eklentiler sekmesi etkin mi (varsayılan: false). Kapalıyken eklenti sekmesi
   * alt gezinme çubuğunda GÖRÜNMEZ; Ayarlar'dan açılabilir.
   */
  extensionsEnabled: boolean;
  /**
   * 10 dakikadan uzun parçalarda (podcast, mix, uzun eserler) kaldığı yerden
   * devam edilsin mi. Konumlar `services/resumePositions.ts` içinde ayrı ve
   * küçük bir anahtarda tutulur; store'a yazılmaz.
   */
  resumeLongTracks: boolean;
  /** Kullanıcıya ait ekolayzer ve ReplayGain ayarları. */
  audioEffects: AudioEffectsSettings;
  /** RunMusic Wrapped kişiselleştirmesi (hangi slaytlar, kapak gösterilsin mi). */
  wrapped: WrappedPreferences;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  appLanguage: 'system',
  defaultSortOption: 'date_desc',
  restoreQueueOnLaunch: true,
  keepPlayingWhenAppKilled: true,
  autoFetchLyrics: true,
  lyricsSourcePreference: 'lrc_red_first',
  openPlayerWithLyrics: false,
  dynamicColorFromArtwork: false,
  presetThemeColor: '#3b82f6',
  reduceMotion: false,
  unlockedThemes: ['#3b82f6'],
  isDynamicColorUnlocked: false,
  hasDismissedDynamicColorBanner: false,
  isDevModeActive: false,
  defaultPlaybackMode: 'repeat-all',
  clearQueueOnTrackSelect: false,
  queueBufferTarget: 20,
  queueReplenishThreshold: 10,
  autoAddToQueue: true,
  extensionsEnabled: false,
  resumeLongTracks: true,
  audioEffects: {
    ...DEFAULT_AUDIO_EFFECTS,
    equalizerBands: [...DEFAULT_AUDIO_EFFECTS.equalizerBands],
  },
  wrapped: {
    slides: [...DEFAULT_WRAPPED_PREFERENCES.slides],
    showArtwork: DEFAULT_WRAPPED_PREFERENCES.showArtwork,
    shareItems: [...DEFAULT_WRAPPED_PREFERENCES.shareItems],
  },
};

export interface TrackMetadata {
  title?: string;
  artist?: string;
  album?: string;
  artwork?: string;
  duration?: number;
}

export interface PlayedHistoryItem {
  id: string;
  url: string;
  title?: string;
  artist?: string;
  artwork?: string;
  duration?: number;
}

interface AppState {
  settings: FilterSettings;
  updateSettings: (settings: Partial<FilterSettings>) => void;

  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  setAudioEffects: (patch: Partial<AudioEffectsSettings>) => void;
  resetAudioEffects: () => void;
  unlockTheme: (colorHex: string) => void;
  unlockDynamicColor: () => void;
  dismissDynamicColorBanner: () => void;
  toggleDevMode: () => boolean;
  resetPreferences: () => void;

  /** Kapak önbelleğini (dosyalar + harita) temizler. */
  clearArtworkCache: () => void;

  allAssets: MediaLibrary.Asset[];
  setAllAssets: (assets: MediaLibrary.Asset[]) => void;

  hiddenTrackIds: string[];
  hideTrack: (id: string) => void;
  unhideTrack: (id: string) => void;
  unhideAllTracks: () => void;

  unplayableTrackIds: string[];
  markTrackUnplayable: (id: string) => void;

  artworkMap: Record<string, string>;
  setArtwork: (id: string, uri: string) => void;
  setBatchArtworks: (artworks: Record<string, string>) => void;

  metadataMap: Record<string, TrackMetadata>;
  setTrackMetadata: (id: string, metadata: TrackMetadata) => void;
  setBatchTrackMetadata: (batch: Record<string, TrackMetadata>) => void;
  resetTrackMetadata: (id: string) => void;

  lyricsCache: Record<string, LyricsCacheEntry>;
  setLyrics: (id: string, lyrics: LyricsResult, alternateKeys?: string[]) => void;
  getLyricsFromCache: (params: {
    id?: string;
    url?: string;
    title?: string;
    artist?: string;
    rawTitle?: string;
  }) => LyricsResult | null;
  clearLyricsCache: () => void;

  /**
   * Parça başına şarkı sözü zaman ofseti (saniye, kanonik parça kimliğiyle).
   * Pozitif değer sözleri geciktirir; negatif değer öne alır.
   */
  lyricsOffsets: Record<string, number>;
  setLyricsOffset: (trackId: string, offsetSeconds: number) => void;
  /**
   * Aynı anda birden fazla anahtarı (kanonik kimlik + kuyruk kimliği + URL)
   * tek bir store güncellemesiyle yazar. Ofset butonuna her basışta ayrı ayrı
   * `setLyricsOffset` çağırmak, tüm fullscreen ağacını ve persist yazımını
   * anahtar sayısı kadar tetikliyordu.
   */
  setLyricsOffsets: (trackIds: string[], offsetSeconds: number) => void;

  /**
   * Manuel "Sırada" (Up Next) kuyruğu: parça kimlikleri, çalınma sırasına göre.
   *
   * Bu öğeler kütüphane bağlamından AYRI tutulur; bağlam devam etmeden önce
   * bunlar çalınır (Apple Music / Spotify "Next in queue" davranışı).
   */
  upNextIds: string[];
  /**
   * Kütüphane bağlamının KARIŞTIRILMAMIŞ kimlik sırası. Shuffle kapatıldığında
   * orijinal sıraya dönebilmek için saklanır.
   */
  contextIds: string[];

  /**
   * Gerçekten dinlenmiş parçaların kronolojik sırası (eskiden yeniye).
   * Kuyruk sırası veya shuffle değişse bile korunur.
   */
  playedHistory: PlayedHistoryItem[];

  setUpNextIds: (ids: string[]) => void;
  setContextIds: (ids: string[]) => void;
  clearUpNext: () => void;
  addToPlayedHistory: (track: PlayedHistoryItem) => void;
  setPlayedHistory: (history: PlayedHistoryItem[]) => void;
  clearPlayedHistory: () => void;

  library: MediaLibrary.Asset[];
  setLibrary: (assets: MediaLibrary.Asset[]) => void;
  isScanning: boolean;
  setIsScanning: (isScanning: boolean) => void;

  isShuffle: boolean;
  setIsShuffle: (isShuffle: boolean) => void;
  isSmartShuffle: boolean;
  setIsSmartShuffle: (isSmartShuffle: boolean) => void;
  repeatMode: RepeatMode;
  setRepeatMode: (mode: RepeatMode) => void;

  isHydrated: boolean;
  setIsHydrated: (isHydrated: boolean) => void;

  /** Kuyruk içeriği her değiştiğinde artırılır; UI ekranlarının anında senkronize olmasını sağlar. */
  queueRevision: number;
  bumpQueueRevision: () => void;

  /**
   * Kullanıcı çalma listeleri. Yalnızca parça KİMLİKLERİ saklanır; başlık,
   * sanatçı ve kapak her açılışta kütüphaneden çözülür (kalıcı kayıt küçük
   * kalsın ve etiket düzenlemeleri otomatik yansısın diye).
   */
  playlists: Playlist[];
  /** Yeni liste oluşturur; ad geçersizse veya listeye sığmıyorsa null döner. */
  createPlaylist: (name: string) => string | null;
  renamePlaylist: (id: string, name: string) => boolean;
  /** Liste siler. Varsayılan "Beğenilenler" listesi silinemez. */
  deletePlaylist: (id: string) => void;
  /** Listeye parçaları ekler; gerçekten eklenen (tekrarsız) sayıyı döner. */
  addTracksToPlaylist: (id: string, trackIds: string[]) => number;
  removeTrackFromPlaylist: (id: string, trackId: string) => void;
  /** Listeden birden fazla parçayı kaldırır; gerçekten çıkarılan sayıyı döner. */
  removeTracksFromPlaylist: (id: string, trackIds: string[]) => number;
  /**
   * Parçayı listede varsa çıkarır, yoksa sona ekler. Parça artık listede ise
   * `true` döner (kalp düğmesinin dolu/boş durumu için).
   */
  toggleTrackInPlaylist: (id: string, trackId: string) => boolean;
  /** Listede bir parçayı başka bir konuma taşır. */
  movePlaylistTrack: (id: string, from: number, to: number) => void;
}

/**
 * Kalıcı depolama şema sürümü. Alanı olmayan eski kayıtlar sürüm 0 sayılır.
 *
 * v19: `preferences.wrapped` (Wrapped slayt seçimleri). Eski kayıtlarda alan
 * yok; migrasyon varsayılanlarla doldurup normalize eder.
 * v20: Wrapped'ten albüm slaytı kaldırıldı, paylaşım kartı seçimleri
 * (`shareItems`) eklendi. Migrasyon yeniden normalize eder: eski kayıtlardaki
 * `albums` slaytı düşer, paylaşım öğeleri varsayılana döner.
 * v21: Şarkı sözü önbelleği ve söz ofsetleri AsyncStorage'dan SQLite'a taşındı
 * (`lyricsStore.ts`). AsyncStorage tek-değer sınırı aşıldığında yazma sessizce
 * durduğu için söz verisi tüm tercihleri de kilitleyebiliyordu. Migrasyon eski
 * kaydı bellekte korur; açılışta bir kez SQLite'a aktarılır ve ancak yazma
 * başarılı olduktan sonra AsyncStorage kaydından düşer.
 * v24: kullanıcı çalma listeleri (`playlists`). Eski kayıtlarda alan yok;
 * migrasyon boş listeyle başlar, bozuk kayıtları normalize eder.
 * v25: varsayılan "Beğenilenler" listesi (`isLiked`). Migrasyon listeyi
 * yoksa oluşturur; oynatıcıdaki kalp düğmesi bu listeye dayanır.
 */
const PERSIST_VERSION = 25;

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      artworkMap: {},
      setArtwork: (id, uri) =>
        set((state) => ({
          artworkMap: { ...state.artworkMap, [id]: uri },
        })),
      setBatchArtworks: (artworks) =>
        set((state) => ({
          artworkMap: { ...state.artworkMap, ...artworks },
        })),

      metadataMap: {},
      setTrackMetadata: (id, metadata) =>
        set((state) => {
          /*
           * Var olan kayıtla BİRLEŞTİRİLİR. Böylece yalnızca birkaç alan
           * gönderen çağıranlar (ör. sanatçı yeniden adlandırma, indirme
           * eşitlemesi) süre veya kullanıcının düzenlediği diğer alanları
           * kazara silmez. `undefined` göndermek alanı yine de temizler.
           */
          const merged = { ...(state.metadataMap[id] || {}), ...metadata };
          const artworkUpdate = merged.artwork ? { [id]: merged.artwork } : {};
          return {
            metadataMap: { ...state.metadataMap, [id]: merged },
            artworkMap: { ...state.artworkMap, ...artworkUpdate },
          };
        }),
      setBatchTrackMetadata: (batch) =>
        set((state) => {
          const artworkUpdates: Record<string, string> = {};
          const nextMetadata = { ...state.metadataMap };
          for (const [id, meta] of Object.entries(batch)) {
            const merged = { ...(nextMetadata[id] || {}), ...meta };
            nextMetadata[id] = merged;
            if (merged.artwork) {
              artworkUpdates[id] = merged.artwork;
            }
          }
          return {
            metadataMap: nextMetadata,
            artworkMap: { ...state.artworkMap, ...artworkUpdates },
          };
        }),
      resetTrackMetadata: (id) =>
        set((state) => {
          const nextMeta = { ...state.metadataMap };
          delete nextMeta[id];
          const nextArt = { ...state.artworkMap };
          delete nextArt[id];
          return {
            metadataMap: nextMeta,
            artworkMap: nextArt,
          };
        }),

      lyricsCache: {},
      setLyrics: (id, lyrics, alternateKeys) => {
        set((state) => {
          // Kanonik kayıt tam içerikle, alternatif anahtarlar yalnızca işaretçi
          // olarak yazılır; aynı içerik diskte tekrar tekrar tutulmaz.
          const updated: Record<string, LyricsCacheEntry> = { ...state.lyricsCache, [id]: lyrics };
          if (alternateKeys && alternateKeys.length > 0) {
            for (const key of alternateKeys) {
              if (key && key !== id) updated[key] = { ref: id };
            }
          }
          return { lyricsCache: updated };
        });
        // Kalıcı katman SQLite; yazma başarısız olsa bile bu oturumdaki
        // bellekteki önbellek çalışmaya devam eder.
        saveLyricsEntry(id, lyrics, alternateKeys).catch((error) => {
          console.warn('[useStore] söz önbelleğe yazılamadı:', error);
        });
      },
      // Alternatif anahtarlar `{ ref }` işaretçisi olabileceği için çözümleme
      // `findLyricsInCache` içinde yapılır (paylaşılan, test edilebilir mantık).
      getLyricsFromCache: (params) => findLyricsInCache(get().lyricsCache, getLyricsCacheKeys(params)),
      clearLyricsCache: () => {
        set({ lyricsCache: {} });
        clearLyricsCacheDB().catch((error) => {
          console.warn('[useStore] söz önbelleği temizlenemedi:', error);
        });
      },

      lyricsOffsets: {},
      setLyricsOffset: (trackId, offsetSeconds) => {
        const key = String(trackId || '').trim();
        if (!key) return;
        const value = normalizeLyricsOffsetValue(offsetSeconds);
        set((state) => {
          const current = state.lyricsOffsets[key];
          if (value === 0) {
            if (current === undefined) return state;
            const next = { ...state.lyricsOffsets };
            delete next[key];
            return { lyricsOffsets: next };
          }
          if (current === value) return state;
          return { lyricsOffsets: { ...state.lyricsOffsets, [key]: value } };
        });
        persistOffsetsIfReady();
      },
      setLyricsOffsets: (trackIds, offsetSeconds) => {
        const keys = Array.from(
          new Set(
            (Array.isArray(trackIds) ? trackIds : [])
              .map((trackId) => String(trackId || '').trim())
              .filter(Boolean)
          )
        );
        if (keys.length === 0) return;

        const value = normalizeLyricsOffsetValue(offsetSeconds);
        set((state) => {
          const next = { ...state.lyricsOffsets };
          let changed = false;

          for (const key of keys) {
            const current = next[key];
            if (value === 0) {
              if (current !== undefined) {
                delete next[key];
                changed = true;
              }
            } else if (current !== value) {
              next[key] = value;
              changed = true;
            }
          }

          return changed ? { lyricsOffsets: next } : state;
        });
        persistOffsetsIfReady();
      },

      upNextIds: [],
      contextIds: [],
      playedHistory: [],
      setUpNextIds: (upNextIds) => set({ upNextIds }),
      setContextIds: (contextIds) => set({ contextIds }),
      clearUpNext: () => set({ upNextIds: [] }),
      addToPlayedHistory: (track) =>
        set((state) => {
          if (!track || !track.id) return state;
          const last = state.playedHistory[state.playedHistory.length - 1];
          if (last && (last.id === track.id || last.url === track.url)) return state;
          return { playedHistory: [...state.playedHistory, track].slice(-20) };
        }),
      setPlayedHistory: (playedHistory) => set({ playedHistory }),
      clearPlayedHistory: () => set({ playedHistory: [] }),

      settings: {
        minLengthSec: null,
        maxLengthSec: null,
        minSizeMB: null,
        maxSizeMB: null,
      },
      updateSettings: (newSettings) =>
        set((state) => ({ settings: { ...state.settings, ...newSettings } })),

      preferences: {
        ...DEFAULT_PREFERENCES,
        audioEffects: normalizeAudioEffects(DEFAULT_PREFERENCES.audioEffects),
      },
      updatePreferences: (patch) =>
        set((state) => ({ preferences: { ...state.preferences, ...patch } })),
      setAudioEffects: (patch) =>
        set((state) => ({
          preferences: {
            ...state.preferences,
            audioEffects: normalizeAudioEffects({
              ...state.preferences.audioEffects,
              ...patch,
            }),
          },
        })),
      resetAudioEffects: () =>
        set((state) => ({
          preferences: {
            ...state.preferences,
            // Reset clears the active EQ/ReplayGain configuration but keeps
            // user-created presets so a reset is not destructive.
            audioEffects: normalizeAudioEffects({
              ...DEFAULT_AUDIO_EFFECTS,
              customPresets: state.preferences.audioEffects?.customPresets ?? [],
            }),
          },
        })),
      unlockTheme: (colorHex) =>
        set((state) => {
          const current = state.preferences.unlockedThemes || ['#3b82f6'];
          const normalized = colorHex.toLowerCase();
          if (current.some((c) => c.toLowerCase() === normalized)) {
            return state;
          }
          return {
            preferences: {
              ...state.preferences,
              unlockedThemes: [...current, colorHex],
            },
          };
        }),
      unlockDynamicColor: () =>
        set((state) => ({
          preferences: {
            ...state.preferences,
            isDynamicColorUnlocked: true,
            dynamicColorFromArtwork: true,
          },
        })),
      dismissDynamicColorBanner: () =>
        set((state) => ({
          preferences: {
            ...state.preferences,
            hasDismissedDynamicColorBanner: true,
          },
        })),
      toggleDevMode: () => {
        let next = false;
        set((state) => {
          next = !state.preferences.isDevModeActive;
          return {
            preferences: {
              ...state.preferences,
              isDevModeActive: next,
            },
          };
        });
        return next;
      },
      resetPreferences: () =>
        set((state) => ({
          preferences: {
            ...DEFAULT_PREFERENCES,
            unlockedThemes: state.preferences.unlockedThemes ?? DEFAULT_PREFERENCES.unlockedThemes,
            isDynamicColorUnlocked: state.preferences.isDynamicColorUnlocked ?? false,
            // Sıfırlama, toggle'ı varsayılana (kapalı) döndürür. Kilit açıklığı
            // korunur ama dinamik renk kullanıcı tekrar açana kadar kapalıdır.
            dynamicColorFromArtwork: DEFAULT_PREFERENCES.dynamicColorFromArtwork,
            isDevModeActive: state.preferences.isDevModeActive ?? false,
            audioEffects: normalizeAudioEffects(DEFAULT_AUDIO_EFFECTS),
          },
        })),

      /**
       * Kapak önbelleğini temizler. `metadataMap` içindeki kapak yolları da
       * bırakılmalı: dosyalar silindiği için eski yollar kırık kalır ve kapaklar
       * bir daha görünmez. Yolu kaldırınca ilgili parça göründüğünde kapak
       * gömülü etiketten yeniden çıkarılır.
       */
      clearArtworkCache: () =>
        set((state) => {
          const nextMeta: Record<string, TrackMetadata> = {};
          for (const [id, meta] of Object.entries(state.metadataMap)) {
            if (meta?.artwork) {
              const { artwork: _artwork, ...rest } = meta;
              nextMeta[id] = rest;
            } else {
              nextMeta[id] = meta;
            }
          }
          return { artworkMap: {}, metadataMap: nextMeta };
        }),

      allAssets: [],
      setAllAssets: (assets) =>
        set((state) => ({
          allAssets: assets,
          library: assets.filter((a) => !state.hiddenTrackIds.includes(a.id)),
        })),

      hiddenTrackIds: [],
      hideTrack: (id) =>
        set((state) => {
          const hiddenTrackIds = state.hiddenTrackIds.includes(id)
            ? state.hiddenTrackIds
            : [...state.hiddenTrackIds, id];
          const baseAssets = state.allAssets.length > 0 ? state.allAssets : state.library;
          return {
            hiddenTrackIds,
            library: baseAssets.filter((a) => !hiddenTrackIds.includes(a.id)),
          };
        }),
      unhideTrack: (id) =>
        set((state) => {
          const hiddenTrackIds = state.hiddenTrackIds.filter((x) => x !== id);
          const unplayableTrackIds = state.unplayableTrackIds.filter((x) => x !== id);
          const baseAssets = state.allAssets.length > 0 ? state.allAssets : state.library;
          return {
            hiddenTrackIds,
            unplayableTrackIds,
            library: baseAssets.filter((a) => !hiddenTrackIds.includes(a.id)),
          };
        }),
      unhideAllTracks: () =>
        set((state) => {
          const baseAssets = state.allAssets.length > 0 ? state.allAssets : state.library;
          return {
            hiddenTrackIds: [],
            unplayableTrackIds: [],
            library: baseAssets,
          };
        }),

      unplayableTrackIds: [],
      markTrackUnplayable: (id) =>
        set((state) => {
          if (!id) return state;
          const unplayableTrackIds = state.unplayableTrackIds.includes(id)
            ? state.unplayableTrackIds
            : [...state.unplayableTrackIds, id];
          const hiddenTrackIds = state.hiddenTrackIds.includes(id)
            ? state.hiddenTrackIds
            : [...state.hiddenTrackIds, id];
          const baseAssets = state.allAssets.length > 0 ? state.allAssets : state.library;
          return {
            unplayableTrackIds,
            hiddenTrackIds,
            contextIds: state.contextIds.filter((x) => x !== id),
            upNextIds: state.upNextIds.filter((x) => x !== id),
            library: baseAssets.filter((a) => !hiddenTrackIds.includes(a.id)),
          };
        }),

      library: [],
      setLibrary: (assets) =>
        set((state) => {
          const merged = new Map<string, MediaLibrary.Asset>();
          for (const asset of assets) {
            merged.set(asset.id, asset);
          }
          // Incremental updates (downloads, duration fixes, cache hydration)
          // often contain only visible library entries. Preserve hidden assets
          // from the previous full set so "unhide" can actually restore them.
          for (const asset of state.allAssets) {
            if (state.hiddenTrackIds.includes(asset.id) && !merged.has(asset.id)) {
              merged.set(asset.id, asset);
            }
          }
          const allAssets = Array.from(merged.values());
          return {
            allAssets,
            library: allAssets.filter((a) => !state.hiddenTrackIds.includes(a.id)),
          };
        }),
      isScanning: false,
      setIsScanning: (isScanning) => set({ isScanning }),

      isShuffle: false,
      setIsShuffle: (isShuffle) => set({ isShuffle }),
      isSmartShuffle: false,
      setIsSmartShuffle: (isSmartShuffle) => set({ isSmartShuffle }),
      repeatMode: RepeatMode.Queue,
      setRepeatMode: (repeatMode) => set({ repeatMode }),

      isHydrated: false,
      setIsHydrated: (isHydrated) => set({ isHydrated }),

      queueRevision: 0,
      bumpQueueRevision: () => set((state) => ({ queueRevision: state.queueRevision + 1 })),

      playlists: [],
      createPlaylist: (name) => {
        const state = get();
        if (state.playlists.length >= MAX_PLAYLISTS) return null;
        const id = makePlaylistId(state.playlists.map((playlist) => playlist.id));
        const record = createPlaylistRecord({ name, id });
        if (!record) return null;
        set({ playlists: [...state.playlists, record] });
        return id;
      },
      renamePlaylist: (id, name) => {
        const normalized = normalizePlaylistName(name);
        if (!normalized) return false;
        let changed = false;
        set((state) => {
          const playlists = state.playlists.map((playlist) => {
            if (playlist.id !== id || playlist.name === normalized) return playlist;
            changed = true;
            return { ...playlist, name: normalized, updatedAt: Date.now() };
          });
          return changed ? { playlists } : state;
        });
        return changed;
      },
      deletePlaylist: (id) =>
        set((state) => {
          const target = state.playlists.find((playlist) => playlist.id === id);
          // Varsayılan "Beğenilenler" listesi silinemez: oynatıcıdaki kalp
          // düğmesi bu listeye dayanır ve her açılışta yeniden oluşturulurdu.
          if (!target || target.isLiked) return state;
          const playlists = state.playlists.filter((playlist) => playlist.id !== id);
          return { playlists };
        }),
      addTracksToPlaylist: (id, trackIds) => {
        let added = 0;
        set((state) => {
          const playlists = state.playlists.map((playlist) => {
            if (playlist.id !== id) return playlist;
            const nextIds = addTracks(playlist.trackIds, trackIds);
            added = nextIds.length - playlist.trackIds.length;
            if (added === 0) return playlist;
            return { ...playlist, trackIds: nextIds, updatedAt: Date.now() };
          });
          return added > 0 ? { playlists } : state;
        });
        return added;
      },
      removeTrackFromPlaylist: (id, trackId) =>
        set((state) => {
          const playlists = state.playlists.map((playlist) => {
            if (playlist.id !== id) return playlist;
            const nextIds = removeTrack(playlist.trackIds, trackId);
            if (nextIds.length === playlist.trackIds.length) return playlist;
            return { ...playlist, trackIds: nextIds, updatedAt: Date.now() };
          });
          return playlists.some((playlist, index) => playlist !== state.playlists[index])
            ? { playlists }
            : state;
        }),
      toggleTrackInPlaylist: (id, trackId) => {
        const key = String(trackId || '').trim();
        if (!key) return false;
        let contained = false;
        set((state) => {
          const playlists = state.playlists.map((playlist) => {
            if (playlist.id !== id) return playlist;
            if (playlist.trackIds.includes(key)) {
              contained = false;
              return {
                ...playlist,
                trackIds: playlist.trackIds.filter((entry) => entry !== key),
                updatedAt: Date.now(),
              };
            }
            const nextIds = addTracks(playlist.trackIds, [key]);
            contained = nextIds.length > playlist.trackIds.length;
            return contained
              ? { ...playlist, trackIds: nextIds, updatedAt: Date.now() }
              : playlist;
          });
          return playlists.some((playlist, index) => playlist !== state.playlists[index])
            ? { playlists }
            : state;
        });
        return contained;
      },
      removeTracksFromPlaylist: (id, trackIds) => {
        let removed = 0;
        set((state) => {
          const playlists = state.playlists.map((playlist) => {
            if (playlist.id !== id) return playlist;
            const nextIds = removeTracks(playlist.trackIds, trackIds);
            removed = playlist.trackIds.length - nextIds.length;
            if (removed === 0) return playlist;
            return { ...playlist, trackIds: nextIds, updatedAt: Date.now() };
          });
          return removed > 0 ? { playlists } : state;
        });
        return removed;
      },
      movePlaylistTrack: (id, from, to) =>
        set((state) => {
          const playlists = state.playlists.map((playlist) => {
            if (playlist.id !== id) return playlist;
            const nextIds = moveTrack(playlist.trackIds, from, to);
            if (nextIds.every((trackId, index) => trackId === playlist.trackIds[index])) {
              return playlist;
            }
            return { ...playlist, trackIds: nextIds, updatedAt: Date.now() };
          });
          return playlists.some((playlist, index) => playlist !== state.playlists[index])
            ? { playlists }
            : state;
        }),
    }),
    {
      name: STORE_STORAGE_KEY,
      storage: createJSONStorage(() => resilientStorage),
      version: PERSIST_VERSION,
      /**
       * Şema migrasyonu. `version` alanı olmayan eski kayıtlar sürüm 0 kabul
       * edilir ve buraya düşer. Yapılan iş: şişmiş söz önbelleğini (her parça
       * ~8 anahtara tam kopya + aday listeleri) tekilleştirip hafifletmek.
       * Bu, AsyncStorage'ın tek-kayıt boyut sınırının aşılıp yazmaların
       * sessizce durmasını engeller; kullanıcı verisi korunur.
       */
      migrate: (persistedState: unknown, fromVersion: number) => {
        const incoming = (persistedState && typeof persistedState === 'object'
          ? persistedState
          : {}) as Record<string, any>;

        const incomingPrefs = (incoming.preferences && typeof incoming.preferences === 'object')
          ? incoming.preferences
          : {};

        const activePreset = incomingPrefs.presetThemeColor || '#3b82f6';
        const existingUnlocked = Array.isArray(incomingPrefs.unlockedThemes)
          ? incomingPrefs.unlockedThemes
          : [];
        const mergedUnlocked = Array.from(new Set(['#3b82f6', activePreset, ...existingUnlocked]));

        const isDynamicUnlocked = Boolean(incomingPrefs.isDynamicColorUnlocked);
        const isDevMode = Boolean(incomingPrefs.isDevModeActive);

        const incomingUnplayableTrackIds = Array.isArray(incoming.unplayableTrackIds)
          ? incoming.unplayableTrackIds
          : [];
        const incomingHiddenTrackIds = Array.isArray(incoming.hiddenTrackIds)
          ? incoming.hiddenTrackIds
          : [];

        // v12: `file://` yollarındaki `#` nedeniyle yanlışlıkla çalınamaz
        // işaretlenen parçaları bir kez kütüphaneye geri getir.
        const legacyPlaybackFailures =
          fromVersion < 12
            ? resetLegacyUnplayableMarks({
                hiddenTrackIds: incomingHiddenTrackIds,
                unplayableTrackIds: incomingUnplayableTrackIds,
              })
            : null;
        const unplayableTrackIds =
          legacyPlaybackFailures?.unplayableTrackIds ?? incomingUnplayableTrackIds;
        const hiddenTrackIds =
          legacyPlaybackFailures?.hiddenTrackIds ?? incomingHiddenTrackIds;

        const migrated = {
          ...incoming,
          hiddenTrackIds,
          unplayableTrackIds,
          // Tercihler eksik/yarım olabilir (v1 kayıtlarında hiç yoktu). Varsayılanlarla
          // birleştirilir ki ileride eklenecek yeni anahtarlar da güvenle dolsun.
          preferences: {
            ...DEFAULT_PREFERENCES,
            ...incomingPrefs,
            unlockedThemes: mergedUnlocked,
            isDynamicColorUnlocked: isDynamicUnlocked,
            dynamicColorFromArtwork: resolveDynamicColorPreference(
              incomingPrefs.dynamicColorFromArtwork,
              isDynamicUnlocked
            ),
            hasDismissedDynamicColorBanner: Boolean(incomingPrefs.hasDismissedDynamicColorBanner),
            isDevModeActive: isDevMode,
            clearQueueOnTrackSelect: Boolean(incomingPrefs.clearQueueOnTrackSelect ?? false),
            queueBufferTarget:
              typeof incomingPrefs.queueBufferTarget === 'number' && incomingPrefs.queueBufferTarget > 0
                ? incomingPrefs.queueBufferTarget
                : DEFAULT_PREFERENCES.queueBufferTarget,
            queueReplenishThreshold:
              typeof incomingPrefs.queueReplenishThreshold === 'number' && incomingPrefs.queueReplenishThreshold > 0
                ? incomingPrefs.queueReplenishThreshold
                : DEFAULT_PREFERENCES.queueReplenishThreshold,
            // v16: kuyruğa otomatik şarkı ekleme anahtarı. Eski kayıtlarda yok;
            // varsayılan açık kabul edilir.
            autoAddToQueue:
              typeof incomingPrefs.autoAddToQueue === 'boolean'
                ? incomingPrefs.autoAddToQueue
                : DEFAULT_PREFERENCES.autoAddToQueue,
            // v17: eklentiler sekmesi. Varsayılan KAPALI; kullanıcı Ayarlar'dan
            // açana kadar sekme ve eklenti yükleme devre dışıdır.
            extensionsEnabled:
              typeof incomingPrefs.extensionsEnabled === 'boolean'
                ? incomingPrefs.extensionsEnabled
                : DEFAULT_PREFERENCES.extensionsEnabled,
            // v22: uzun parçalarda kaldığı yerden devam. Eski kayıtlarda yok;
            // varsayılan AÇIK (yalnızca 10 dakikadan uzun parçaları etkiler).
            resumeLongTracks:
              typeof incomingPrefs.resumeLongTracks === 'boolean'
                ? incomingPrefs.resumeLongTracks
                : DEFAULT_PREFERENCES.resumeLongTracks,
            // v14: ekolayzer + ReplayGain. v15: kullanıcı presetleri.
            // Eski kayıtlarda yok; güvenli varsayılanlarla doldurulur,
            // mevcut değerler aralığa sıkıştırılır.
            audioEffects: normalizeAudioEffects(incomingPrefs.audioEffects),
            // v18: lrc.red ana sağlayıcı oldu; `lrclib_only` seçeneği kaldırıldı.
            lyricsSourcePreference: normalizeLyricsSourcePreference(
              incomingPrefs.lyricsSourcePreference,
              fromVersion
            ),
            // v19: Wrapped kişiselleştirmesi. Eski kayıtlarda yok; tüm
            // slaytlar açık ve kapak görünür olacak şekilde doldurulur.
            wrapped: normalizeWrappedPreferences(incomingPrefs.wrapped),
            // v23: açılışta geçerli oynatma modu. Eski kayıtlarda yok;
            // varsayılan "Tümünü tekrarla" (önceki davranışla aynı).
            defaultPlaybackMode: DEFAULT_PLAYBACK_MODES.includes(
              incomingPrefs.defaultPlaybackMode
            )
              ? incomingPrefs.defaultPlaybackMode
              : DEFAULT_PREFERENCES.defaultPlaybackMode,
          },
          isSmartShuffle: Boolean(incoming.isSmartShuffle),
          lyricsCache: normalizeLyricsCache(incoming.lyricsCache),
          lyricsOffsets: normalizeLyricsOffsets(incoming.lyricsOffsets),
          // v24: çalma listeleri. Eski kayıtlarda yok; bozuk girdiler ayıklanır.
          // v25: varsayılan "Beğenilenler" listesi garanti edilir.
          playlists: ensureLikedPlaylist(
            normalizePlaylists(incoming.playlists),
            likedPlaylistName(incomingPrefs.appLanguage)
          ),
        };

        console.log(
          `[persist] şema migrasyonu: v${fromVersion} -> v${PERSIST_VERSION} ` +
            `(${Object.keys(migrated.lyricsCache).length} söz anahtarı, ` +
            `${Object.keys(migrated.lyricsOffsets).length} söz ofseti normalize edildi)`
        );
        return migrated;
      },
      partialize: (state) => ({
        settings: state.settings,
        preferences: {
          ...state.preferences,
          audioEffects: normalizeAudioEffects(state.preferences.audioEffects),
        },
        isShuffle: state.isShuffle,
        isSmartShuffle: state.isSmartShuffle,
        repeatMode: state.repeatMode,
        hiddenTrackIds: state.hiddenTrackIds,
        unplayableTrackIds: state.unplayableTrackIds,
        artworkMap: state.artworkMap,
        metadataMap: state.metadataMap,
        // Söz önbelleği ve ofsetler ARTIK AsyncStorage'a yazılmaz; SQLite'ta
        // tutulur (bkz. services/lyricsStore.ts). Böylece tek-kayıt boyut sınırı
        // nedeniyle tüm store yazımının sessizce durması riski ortadan kalkar.
        // Kuyruk modeli: bağlam sırası + manuel "Sırada" listesi (yalnızca kimlikler).
        contextIds: state.contextIds,
        upNextIds: state.upNextIds,
        // Çalma listeleri yalnızca parça kimlikleri taşır; kapak/başlık gibi
        // türetilebilir alanlar kalıcı kayda yazılmaz.
        playlists: state.playlists,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          // Söz verisi SQLite'tan yüklendikten SONRA `isHydrated` işaretlenir
          // (aşağıdaki finishHydration). Böylece ilk karede söz ofsetleri hazır olur.
          if ((state as any).lastPlaybackState) {
            delete (state as any).lastPlaybackState;
          }
        }
      },
    }
  )
);

/**
 * Söz verisi SQLite'tan yüklenene kadar `isHydrated` işaretlenmez.
 * Açılış ekranı bu bayrağı beklediği için sözler/ofsetler ilk karede hazırdır.
 */
let lyricsStorageReady = false;
let lyricsBootstrapPromise: Promise<void> | null = null;
let hydrationHandled = false;

function persistOffsetsIfReady(): void {
  if (!lyricsStorageReady) return;
  scheduleLyricsOffsetsSave(useStore.getState().lyricsOffsets);
}

async function bootstrapLyricsStorage(): Promise<void> {
  const state = useStore.getState();

  // v20 ve öncesinde sözler AsyncStorage'daydı. Migrasyon onları belleğe alır;
  // burada BİR KEZ SQLite'a taşınır. Taşıma başarılı olmadan bayrak yazılmaz.
  await importLegacyLyricsOnce({
    cache: state.lyricsCache,
    offsets: state.lyricsOffsets,
  });

  const [cache, offsets] = await Promise.all([loadLyricsCache(), loadLyricsOffsets()]);
  useStore.setState({ lyricsCache: cache, lyricsOffsets: offsets });
  lyricsStorageReady = true;
}

function finishHydration(): void {
  if (hydrationHandled) return;
  hydrationHandled = true;

  // Yeni kurulumda `migrate` çalışmaz; varsayılan "Beğenilenler" listesi
  // burada garanti edilir. Mevcut liste varsa dizi kimliği değişmez, gereksiz
  // bir yazma tetiklenmez.
  const current = useStore.getState();
  const ensuredPlaylists = ensureLikedPlaylist(
    current.playlists,
    likedPlaylistName(current.preferences.appLanguage)
  );
  if (ensuredPlaylists !== current.playlists) {
    useStore.setState({ playlists: ensuredPlaylists });
  }

  const bootstrap = (lyricsBootstrapPromise ??= bootstrapLyricsStorage());
  bootstrap
    .catch((error) => {
      // SQLite açılamazsa uygulama yine açılsın: bu oturumda migrasyondan gelen
      // bellekteki sözlerle devam edilir, sonraki açılışta taşıma yeniden denenir.
      console.warn('[useStore] söz veritabanı hazırlanamadı:', error);
      lyricsStorageReady = true;
    })
    .finally(() => {
      useStore.getState().setIsHydrated(true);
    });
}

if (typeof useStore.persist?.onFinishHydration === 'function') {
  useStore.persist.onFinishHydration(finishHydration);
}
if (useStore.persist?.hasHydrated?.()) {
  finishHydration();
}

