/**
 * Basit gezinme geçmişi (rota yığını).
 *
 * NEDEN: Uygulamadaki ikincil ekranlar (istatistik, Wrapped, sanatçı, ayarlar,
 * liste detayı) ayrı bir Stack'te değil, sekme yönlendiricisinin gizli
 * sekmeleri olarak açılıyor. Bu yüzden Android'in donanım geri tuşu
 * `router.back()` ile gerçek bir "önceki ekran"a dönemiyor; sekme
 * yönlendiricisi her zaman ilk sekmeye (kütüphane) dönüyordu. Kullanıcı
 * Wrapped'den geri bastığında İstatistikler yerine kütüphaneye düşüyordu.
 *
 * Çözüm: kök düzende rota değişimlerini sırayla kaydetmek ve geri tuşunda
 * gerçekten bir önceki rotaya dönmek. Geçmiş yalnızca bellekte tutulur;
 * uygulama yeniden başladığında sıfırlanır.
 */

const MAX_HISTORY = 30;

let history: string[] = [];

/** Rota değişimini kaydeder; aynı rotanın art arda tekrarını yok sayar. */
export function recordNavigation(pathname: string | null | undefined): void {
  const path = typeof pathname === 'string' ? pathname.trim() : '';
  if (!path) return;
  if (history[history.length - 1] === path) return;
  history.push(path);
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }
}

/**
 * Geri tuşunda dönülecek rotayı döndürür ve geçmişi buna göre kırpar.
 *
 * `currentPath` verilmezse geçmişteki son rota mevcut kabul edilir. Geçmiş
 * boşsa `null` döner; çağıran taraf kütüphaneye dönmelidir.
 */
export function consumeBackTarget(currentPath?: string): string | null {
  const current = typeof currentPath === 'string' ? currentPath : undefined;
  if (current) {
    while (history.length > 0 && history[history.length - 1] === current) {
      history.pop();
    }
  }
  const target = history.pop();
  return target ?? null;
}

/** Testler ve tanılama için geçmişin kopyası. */
export function getNavigationHistory(): string[] {
  return [...history];
}

/** Testler için geçmişi temizler. */
export function resetNavigationHistory(initial: string[] = []): void {
  history = initial.filter((entry) => typeof entry === 'string' && entry.length > 0);
}
