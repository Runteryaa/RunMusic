import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { router, useFocusEffect, usePathname } from 'expo-router';

import { consumeBackTarget } from '../services/navHistory';

/**
 * İkincil ekranlarda (istatistik, Wrapped, sanatçı, ayarlar, efektler) donanım
 * geri tuşunu gerçekten bir önceki ekrana döndürür.
 *
 * NEDEN: Bu ekranlar sekme yığınında değil, gizli sekme olarak açılıyor. Bu
 * yüzden `router.back()` her zaman ilk sekmeye (kütüphane) dönüyordu; örneğin
 * Wrapped'den geri basınca İstatistikler atlanıyordu. Artık `navHistory`
 * hizmetindeki rota geçmişi kullanılır: Wrapped → İstatistikler → Ayarlar.
 *
 * Geçmiş yoksa kütüphaneye dönülür. Hiçbir durumda oynatıcı kapatılmaz ve
 * çalan şarkı durdurulmaz; oynatıcıyı tamamen kapatmak için Ayarlar > Bellek
 * Tanılama bölümündeki düğme kullanılır (bkz. `shutdownPlayback`).
 *
 * `useFocusEffect` şart: sekmeler ziyaret edildikten sonra bağlı kalır. Ekran
 * odakta değilken de kayıtlı olsaydı, kütüphanede geri tuşuna basıldığında bu
 * işleyici devreye girip uygulamanın kapanmasını engellerdi.
 */
export function useBackToLibrary(): void {
  const pathname = usePathname();

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        const target = consumeBackTarget(pathname);
        router.navigate(target ?? '/');
        return true;
      });
      return () => subscription.remove();
    }, [pathname])
  );
}
