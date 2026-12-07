# RunMusic — Gizlilik Politikası

**Yayımlanan sürüm (Google Play'de bağlantı olarak kullanılacak):**
https://runteryaa.github.io/RunMusic/privacy.html

**Kullanım Şartları:** https://runteryaa.github.io/RunMusic/terms.html

Bu dosya yalnızca yönlendirme ve özet amaçlıdır. **Tek doğru kaynak `privacy.html`**
dosyasıdır; politika metnini değiştirirken orayı düzenleyin (aynı metin hem Türkçe
hem İngilizce olarak o sayfada duruyor), sonra değişikliği yayına alın:

```bash
gh workflow run pages.yml
```

## Özet

| Konu | Durum |
|---|---|
| Hesap | Yok |
| Reklam / reklam kimliği (AD_ID) | Yok |
| Analitik / takip SDK'sı | Yok |
| Müzik dosyaları, geçmiş, listeler, ayarlar | Yalnızca cihazda |
| Çökme raporları | Firebase Crashlytics (teknik veri, ~90 gün) |
| İsteğe bağlı ağ özellikleri | Söz/kapak arama, Last.fm, ListenBrainz, eklentiler |
| Veri satışı | Yok |

## Yayın öncesi kontrol

- [ ] `privacy.html` ve `terms.html` içindeki iletişim bölümüne gerçek e-posta adresini ekle
      (şu an GitHub Issues bağlantısı var).
- [ ] Google Play Console → Mağaza girişi → **İletişim e-postası** alanını doldur.
- [ ] Pages yayınını çalıştır ve iki sayfanın da açıldığını doğrula.
- [ ] Play Console → **Veri güvenliği** formunu `STORE_LISTING.md` içindeki yanıtlarla doldur.

Ayrıntılı Play yayın adımları: [`docs/PLAY_RELEASE.md`](docs/PLAY_RELEASE.md)
