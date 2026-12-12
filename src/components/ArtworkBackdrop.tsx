import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { getArtworkAsync } from '../../modules/audio-artwork/src';

/**
 * Tam ekran oynatıcının arka plan kapak katmanı.
 *
 * NEDEN AYRI BİLEŞEN: kütüphane satırları `TrackArtwork` üzerinden onarım
 * yapıyor, fakat oynatıcının büyük kapak katmanı düz bir `Image`'dı ve hatayı
 * yutuyordu. Android önbelleği temizlediğinde yol bayat kalıyor, kütüphanede
 * kapağı olan şarkının oynatıcıda hiç kapağı görünmüyordu.
 *
 * Burada hata veya eksik yol durumunda kapak gömülü etiketten yeniden çıkarılır
 * ve katman yeniden bağlanarak yüklenir. Sonsuz deneme yok.
 */
export function ArtworkBackdrop({
  uri,
  trackId,
  trackUri,
}: {
  uri?: string | null;
  trackId?: string | null;
  trackUri?: string | null;
}) {
  const [resolvedUri, setResolvedUri] = useState<string | null>(uri ?? null);
  const [reloadToken, setReloadToken] = useState(0);
  const attemptsRef = useRef(0);

  useEffect(() => {
    setResolvedUri(uri ?? null);
    setReloadToken(0);
    attemptsRef.current = 0;
  }, [uri, trackId]);

  const extract = useCallback(async (): Promise<string | null> => {
    if (!trackUri) return null;
    // Sonsuz yeniden deneme koruması: aynı parça için en fazla 2 çıkarma.
    if (attemptsRef.current >= 2) return null;
    attemptsRef.current += 1;
    try {
      return await getArtworkAsync(trackUri, trackId ?? null);
    } catch {
      return null;
    }
  }, [trackId, trackUri]);

  // Yol hiç yoksa (kapak haritaları boş) doğrudan çıkarmayı dene.
  useEffect(() => {
    if (uri) return;
    let cancelled = false;
    void extract().then((next) => {
      if (cancelled || !next) return;
      setResolvedUri(next);
      setReloadToken((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [uri, extract]);

  const handleError = useCallback(() => {
    void extract().then((next) => {
      if (!next) {
        // Kapak gerçekten yok: bozuk katmanı ekranda tutma.
        setResolvedUri(null);
        return;
      }
      setResolvedUri(next);
      setReloadToken((n) => n + 1);
    });
  }, [extract]);

  if (!resolvedUri) return null;

  return (
    <Image
      key={`${resolvedUri}::${reloadToken}`}
      source={{ uri: resolvedUri }}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      transition={500}
      onError={handleError}
    />
  );
}
