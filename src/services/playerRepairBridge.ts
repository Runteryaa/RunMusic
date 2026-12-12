/**
 * Köprü kaybı sonrası onarım isteği için küçük bir ara katman.
 *
 * NEDEN AYRI DOSYA: `playerBootstrap` zaten `queueController`'ı içe aktarıyor
 * (hata işleyicisi, kuyruk kurma). `queueController`'ın da `playerBootstrap`'ı
 * doğrudan içe aktarması döngüsel bağımlılık yaratır ve Metro'da modül
 * başlatma sırasına göre `undefined` fonksiyonlara yol açabilir. Burada yalnızca
 * bir fonksiyon kaydı tutulur; böylece `queueController` bağımlılık grafiğinde
 * geriye doğru bir ok oluşmaz.
 */
type PlayerRepairFn = () => Promise<boolean>;

let repairFn: PlayerRepairFn | null = null;

/** `playerBootstrap` modülü yüklenirken kendi onarım fonksiyonunu kaydeder. */
export function registerPlayerRepairHandler(fn: PlayerRepairFn): void {
  repairFn = fn;
}

/**
 * Oynatıcıyı zorla yeniden kurar + kuyruğu geri yükler.
 *
 * Yalnızca native köprünün gerçekten kaybolduğu durumlarda (ör.
 * `player_not_initialized`) çağrılmalıdır. Kayıt yoksa `false` döner.
 */
export async function requestPlayerRepair(): Promise<boolean> {
  if (!repairFn) return false;
  try {
    return await repairFn();
  } catch {
    return false;
  }
}
