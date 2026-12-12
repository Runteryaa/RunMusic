import { useEffect } from 'react';
import { AppState } from 'react-native';
import { ensureNativeQueueRestored, ensurePlayerReady } from '../services/playerBootstrap';

/**
 * Oynatıcının native katmanı hâlâ ayakta mı diye öne gelindiğinde yoklar.
 *
 * NEDEN: Android, uzun süre arka planda kalan uygulamalarda bağlı arka plan
 * servisini geri kazanıp yeniden oluşturabiliyor. Bu durumda `setupPlayer()`
 * bir kez çalıştığı için JS tarafı oynatıcıyı "hazır" sanmaya devam ediyor;
 * sonuçta oynatma kısa bir an başlıyor gibi görünüp susuyor ve uygulama
 * tamamen kapatılıp açılana kadar düzelmiyordu. Burada yalnızca hazırlık
 * kontrolü yapılır: oynatma kendiliğinden BAŞLATILMAZ, yalnızca ölü oynatıcı
 * uygulama öne geldiğinde onarılır. Böylece kullanıcı "oynat"a bastığında ilk
 * denemede çalışır.
 *
 * Ayrıca servis yeniden oluşturulduğunda native kuyruk boşalır; kuyruk
 * anlık görüntüsü varsa burada sessizce geri yüklenir (çalan bir kuyruk asla
 * ezilmez).
 */
export function usePlayerHealthCheck(): void {
  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      // `setupPlayer` yalnızca ön planda çağrılabilir; arka planda yoklama yok.
      if (AppState.currentState !== 'active') return;
      const ready = await ensurePlayerReady();
      if (cancelled || !ready) return;
      await ensureNativeQueueRestored();
    };

    void check();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);
}
