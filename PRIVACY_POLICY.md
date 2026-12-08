# RunMusic — Gizlilik Politikası

**Yayımlanan sürüm (Google Play'de bağlantı olarak kullanılacak):**
https://runteryaa.github.io/RunMusic/privacy.html

**KVKK Aydınlatma Metni:** https://runteryaa.github.io/RunMusic/kvkk.html

**Kullanım Şartları:** https://runteryaa.github.io/RunMusic/terms.html

Bu dosya yalnızca yönlendirme ve özet amaçlıdır. **Tek doğru kaynak `privacy.html`,
`kvkk.html` ve `terms.html`** dosyalarıdır; metinleri değiştirirken orayı düzenleyin
(aynı metin hem Türkçe hem İngilizce olarak o sayfalarda duruyor), sonra değişikliği
yayına alın:

```bash
gh workflow run pages.yml
```

## Veri sorumlusu

| Alan | Değer |
|---|---|
| Ad | Runterya (bireysel geliştirici) |
| Adres | Ankara, Türkiye |
| E-posta | runterya@proton.me |
| Uygulama | RunMusic (`com.runterya.music`) |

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
| VERBİS kaydı | Gerekmiyor (eşik altı) |

## Uygulama içinde erişim

Metinler uygulama içinden de açılır: **Ayarlar → Yasal**
(Gizlilik Politikası, KVKK Aydınlatma Metni, Kullanım Şartları, İletişim).
Bağlantılar `expo-web-browser` ile uygulama içi sayfa olarak gösterilir.

## Yayın öncesi kontrol

- [x] `privacy.html`, `kvkk.html` ve `terms.html` içindeki iletişim bölümlerinde
      gerçek e-posta (`runterya@proton.me`) ve adres (Ankara, Türkiye) yazılı.
- [ ] Google Play Console → Mağaza girişi → **İletişim e-postası** alanına
      `runterya@proton.me` yaz (Play Console'a giriş yapmadan bu adım yapılamaz).
- [ ] Pages yayınını çalıştır ve üç sayfanın da açıldığını doğrula.
- [ ] Play Console → **Veri güvenliği** formunu `STORE_LISTING.md` içindeki yanıtlarla doldur.

Ayrıntılı Play yayın adımları: [`docs/PLAY_RELEASE.md`](docs/PLAY_RELEASE.md)
