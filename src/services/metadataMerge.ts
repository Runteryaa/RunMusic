/**
 * Metadata birleştirme yardımcıları (native bağımlılığı yok, Node'da test edilir).
 *
 * NEDEN: İndirilen parçaların bilgileri her açılışta/taramada indirme
 * görevinden yeniden yazılıyordu. Kullanıcı bir parçanın adını/sanatçısını
 * düzenlediğinde, sonraki tarama bu düzenlemeyi eski (ham) değerlerle
 * eziyordu. Bu yardımcılar, var olan kaydı KORUYUP yalnızca eksik alanları
 * tamamlayarak düzenlemelerin kaybolmasını engeller.
 */

export interface EditableTrackMetadata {
  title?: string;
  artist?: string;
  album?: string;
  artwork?: string;
  duration?: number;
}

/** Bir metadata alanının "boş" sayıldığı değerler. */
function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

const MERGEABLE_KEYS = ['title', 'artist', 'album', 'artwork', 'duration'] as const;

/**
 * Var olan metadata'yı korur; `incoming` yalnızca **eksik** alanları doldurur.
 *
 * Dönen değer `null` ise yazılacak bir değişiklik yoktur (gereksiz store
 * güncellemesinden kaçınmak için).
 */
export function mergePreservingEdits(
  existing: EditableTrackMetadata | undefined | null,
  incoming: EditableTrackMetadata
): EditableTrackMetadata | null {
  if (!existing) return { ...incoming };

  const merged: EditableTrackMetadata = { ...existing };
  let changed = false;
  for (const key of MERGEABLE_KEYS) {
    const next = incoming[key];
    if (isEmpty(next)) continue;
    if (!isEmpty(merged[key])) continue;
    (merged as Record<string, unknown>)[key] = next;
    changed = true;
  }
  return changed ? merged : null;
}

/**
 * Aynı parçanın farklı kimlik anahtarları (kütüphane kimliği, dosya yolu, indirme
 * kimliği) için koruyucu metadata partisi üretir.
 *
 * Var olan bir kayıt anahtarlardan herhangi birinde bulunursa onun değerleri
 * tüm anahtarlara temel alınır; böylece kullanıcı düzenlemesi hangi anahtarla
 * kaydedilmiş olursa olsun korunur.
 */
export function buildPreservingMetadataBatch(params: {
  ids: string[];
  incoming: EditableTrackMetadata;
  existing: Record<string, EditableTrackMetadata | undefined>;
}): Record<string, EditableTrackMetadata> {
  const { ids, incoming, existing } = params;
  const batch: Record<string, EditableTrackMetadata> = {};

  let base: EditableTrackMetadata | undefined;
  for (const id of ids) {
    const entry = existing[id];
    if (entry) {
      base = entry;
      break;
    }
  }

  for (const id of ids) {
    if (!id) continue;
    const merged = mergePreservingEdits(existing[id] ?? base, incoming);
    if (merged) batch[id] = merged;
  }

  return batch;
}

/**
 * Henüz kapak kaydı olmayan anahtarlar için kapak partisi üretir. Var olan
 * (kullanıcının seçtiği) kapak asla ezilmez.
 */
export function buildMissingArtworkBatch(params: {
  ids: string[];
  artwork?: string;
  existing: Record<string, string | undefined>;
}): Record<string, string> {
  const { ids, artwork, existing } = params;
  const batch: Record<string, string> = {};
  if (!artwork) return batch;
  for (const id of ids) {
    if (!id) continue;
    if (isEmpty(existing[id])) batch[id] = artwork;
  }
  return batch;
}
