# Google Play yayın rehberi (RunMusic)

Bu dosya, RunMusic'i **bireysel (personal) Google Play geliştirici hesabıyla** Türkiye ve
dünya genelinde yayına almak için gereken her adımı sırayla anlatır. Kod tarafında
yapılan hazırlıklar da burada listelenmiştir.

---

## 0. Kısa cevap: reklamları kaldırmak zorunda mıyım?

**Hayır, Google Play reklamı yasaklamaz.** Reklamla ilgili kurallar şunlardır:

- Uygulamada reklam varsa mağaza girişinde **"Reklam içeriyor: Evet"** seçilmelidir.
- Reklamlar uygulamanın içerik derecelendirmesine uygun olmalıdır.
- Tam ekran (interstitial) reklamlar kullanıcının beklemediği anda çıkamaz, 15 saniye
  içinde kapatılabilir olmalıdır. **Ödüllü (rewarded) reklamlar bu kuraldan muaftır** —
  yani "reklam izle, temayı aç" akışı tek başına politika ihlali değildir.
- Reklam kimliği (`AD_ID`) kullanılıyorsa veri güvenliği formunda beyan edilmelidir.
- Uygulama çocuklara yönelikse ek reklam kuralları (Families politikası) geçerlidir.

**Ama bu projede reklamları tamamen kaldırdım**, çünkü:

1. Mağaza metinleri ve gizlilik politikası zaten **"reklamsız"** diyordu. Reklamla
   yayınlamak "aldatıcı davranış" riski taşır.
2. `app.json` ve `adService.ts` içindeki kimlikler **AdMob test kimlikleriydi**
   (`ca-app-pub-3940256099942544...`). Test kimlikleriyle yayına çıkmak gelir getirmez;
   gerçek kimlik + UMP onay akışı + `AD_ID` beyanı gerekirdi.
3. Türkiye'de ödüllü reklam doluluk oranı düşük; kullanıcı "reklam yüklenemedi" hatasıyla
   kilitli tema görürdü.
4. İlk yayında inceleme riskini en aza indirmek için en temiz profil: reklam yok, takip yok.

**Reklamları sonra geri getirmek isterseniz:** `react-native-google-mobile-ads` paketini
yeniden ekleyin, gerçek AdMob uygulama/ünite kimliklerini girin, `app.json` içindeki
`blockedPermissions` listesinden `AD_ID` maddelerini çıkarın, GDPR/KVKK için UMP onay
ekranını bağlayın ve mağaza girişini "Reklam içeriyor: Evet" yapın. Ayrıntı:
<https://support.google.com/googleplay/android-developer/answer/9857753>

---

## 1. Bireysel hesap için zorunlu test süreci

13 Kasım 2023'ten **sonra** açılan bireysel hesaplar, üretime çıkmadan önce:

- **En az 12 test kullanıcısı** ile
- **kesintisiz 14 gün** boyunca
- **kapalı test (closed testing)** yürütmek zorundadır.

Ayrıntılar ve istisnalar:
<https://support.google.com/googleplay/android-developer/answer/14151465>

Pratik sonuç: uygulamayı bugün yükleseniz bile üretime geçiş **en erken 14 gün sonra**
mümkün. Bu yüzden sıralama şöyle olmalı:

1. Hesap ayarları + kimlik doğrulama tamamlanır,
2. ilk AAB kapalı teste yüklenir,
3. 12 kişi test programına katılır (opt-in) ve **14 gün boyunca çıkmaz**,
4. 14 gün dolunca "Üretim erişimi için başvur" doldurulur,
5. Google incelemesi (genelde ≤ 7 gün) sonrası üretim açılır.

> Test kullanıcıları aynı ülkeden olmak zorunda değil; 12 farklı Google hesabı yeterli.
> Testçiler **çıkar ve tekrar girerse 14 gün sıfırlanır**.

Ek olarak yeni hesaplar için **cihaz doğrulama** ve **kimlik doğrulama** (kimlik kartı +
selfie) gerekir: <https://support.google.com/googleplay/android-developer/answer/14151465>

---

## 2. Hesap ve ücretler

| Kalem | Durum |
|---|---|
| Geliştirici kayıt ücreti | Tek seferlik **25 USD** (hesap açarken) |
| Yıllık ücret | Yok |
| Uygulama ücretsizse ödeme profili | Yalnızca kimlik/vergi bilgisi; satış yok |
| Türkiye'de vergi | Ücretsiz uygulamada KDV/stopaj doğmaz. Ücretli uygulama veya abonelik eklerseniz Google, Türkiye'de vergi mükellefi olarak KDV'yi tahsil edip beyan eder; Play Console → Ödemeler bölümünden vergi bilgilerinizi girmeniz gerekir. |
| Ödeme eşiği | Ücretsiz uygulamada yok |

---

## 3. Türkiye'ye özgü yükümlülükler

- **KVKK (6698):** Uygulama sınırlı da olsa veri işlediği için **aydınlatma metni**
  yayımlamak zorunludur. Ayrı `kvkk.html` sayfası bu metni içerir (veri sorumlusu,
  işlenen veriler, amaç, hukuki sebep, aktarım, saklama, m.11 hakları, başvuru yöntemi).
  Çökme raporları için hukuki dayanak: **meşru menfaat** (KVKK m.5/2-f).
  Metne uygulamadan da erişilir: **Ayarlar → Yasal → KVKK Aydınlatma Metni**.
- **VERBİS:** Veri Sorumluları Sicili'ne kayıt, çalışan sayısı ve yıllık gelir eşiklerine
  bağlıdır. Bireysel geliştirici bu eşiklerin altında olduğundan **kayıt gerekmez**;
  yine de aydınlatma metni zorunludur.
- **Yerel temsilci (5651 m.9/A):** Bu yükümlülük **yurt dışında yerleşik** yer/içerik
  sağlayıcıları içindir. Türkiye'de yerleşik bireysel geliştirici için **gerekmez**.
  Mağaza dağıtımını Google yaptığı için "yer sağlayıcı" Google'dır.
- **Tüketici hukuku:** Uygulama ücretsiz olduğundan mesafeli satış sözleşmesi doğmaz.
  `terms.html` yine de kullanım şartlarını ve sorumluluk sınırlarını düzenler.
- **Türkçe içerik:** Mağaza girişinde Türkçe varsayılan dil olmalı; uygulama arayüzü hem
  Türkçe hem İngilizce (sistem diline göre) çalışır.
- **5651 / BTK içerik kaldırma:** Bir hak sahibi bildirimi gelirse iletişim kanalı
  `privacy.html` / `terms.html` içinde tanımlıdır.

---

## 4. Global uyumluluk

- **GDPR (AB/EEA):** Çökme verisi için meşru menfaat; Google ile SCC kapsamında aktarım.
  `privacy.html` haklar (erişim, silme, itiraz) ve iletişim bilgisini içerir.
- **UK GDPR:** Aynı metin geçerli.
- **CCPA/CPRA (Kaliforniya):** Veri satışı yok; "Do Not Sell" gerekliliği doğmaz.
- **LGPD (Brezilya) / PIPL (Çin) / KVKK:** Aynı ilke — minimum veri, cihazda işleme.
- **Yaş derecelendirmesi:** IARC anketi ülkeye göre otomatik derecelendirir
  (Türkiye'de genelde "Genel izleyici", ABD'de "Everyone").
  Eklentiler nedeniyle anket "12+" çıkarabilir; **anketin verdiği sonucu kabul edin**,
  elle düşürmeye çalışmayın.

---

## 5. Bu depoda yapılan hazırlıklar

### Reklamlar ve tema kilitleri
- `react-native-google-mobile-ads` bağımlılığı ve `app.json` eklentisi kaldırıldı.
- `src/components/AdBanner.tsx` ve `src/services/adService.ts` silindi; tüm ekranlardaki
  banner/ interstitial / ödüllü reklam kullanımları temizlendi.
- Tema renkleri ve **dinamik renk** artık ücretsiz: kilit/ödüllü reklam akışı kaldırıldı,
  `unlockedThemes` varsayılanı tüm paleti içerir, `useThemeStore` kilidi artık okumuyor.
- Ölü stiller ve kullanılmayan "reklam izle" arayüzleri temizlendi.

### İzinler (`app.json`)
Kaldırılan / engellenen izinler (Play incelemesinde ek beyan gerektirenler):

| İzin | Neden kaldırıldı |
|---|---|
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | BLE eşleştirme `minSdk 31+` için gerekmiyor; konum beyanı istememek için. `plugins/withNoLocationPermissions.js` bunları manifest'ten (BLE eklentisinin eklediği `uses-permission-sdk-23` dâhil) tamamen siler. `BLUETOOTH_SCAN` ise `neverForLocation` bayrağıyla bildirilir. |
| `RECORD_AUDIO` | Uygulama ses kaydetmiyor |
| `SYSTEM_ALERT_WINDOW` | Ekran üstü katman kullanılmıyor |
| `VIBRATE` | Ürün kararı: titreşim yok |
| `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_VISUAL_USER_SELECTED` | Kapak seçimi sistem foto seçici ile yapılıyor; paylaşım kartı kaydetme yalnızca yazma yolu kullanıyor |
| `FOREGROUND_SERVICE_CONNECTED_DEVICE` | Bağlı cihaz ön plan hizmeti başlatılmıyor |
| `AD_ID` | Reklam kimliği kullanılmıyor (reklam yok) |

Kalan izinler: internet/ağ, Wi-Fi multicast (yerel keşif), medya oynatma ön plan hizmeti,
`READ_MEDIA_AUDIO`, bildirim, Bluetooth (Connecto), `MODIFY_AUDIO_SETTINGS`, `WAKE_LOCK`.

Ek olarak `READ_EXTERNAL_STORAGE` / `WRITE_EXTERNAL_STORAGE` **yalnızca Android 12 ve
altında geçerli olacak şekilde `maxSdkVersion=32` ile** kalır:

- Android 12'de ses dosyalarını listelemek (Android 13+ bunun yerine `READ_MEDIA_AUDIO`
  kullanır),
- Android 12'de Wrapped/söz paylaşım kartını galeriye kaydetmek.

Android 13+ bu izinleri yok sayar ve Play, `maxSdkVersion` sınırı sayesinde bunları
hassas izin olarak değerlendirmez.

> `targetSdkVersion: 36`, `compileSdkVersion: 36` → **31 Ağustos 2026 sonrası yeni
> uygulamalar için zorunlu olan Android 16 hedefi** karşılanıyor.
> `minSdkVersion: 31` (Android 12+) bilinçli bir tercih: BLE ve depolama izinleri bu
> sayede tek ve basit yoldan çalışıyor.

### Yasal metinler
- `privacy.html` — gizlilik politikası (TR + EN):
  `https://runteryaa.github.io/RunMusic/privacy.html`
- `kvkk.html` — KVKK aydınlatma metni (TR + EN özet):
  `https://runteryaa.github.io/RunMusic/kvkk.html`
- `terms.html` — kullanım şartları (TR + EN):
  `https://runteryaa.github.io/RunMusic/terms.html`
- `PRIVACY_POLICY.md` — özet + yayın kontrol listesi (asıl metin HTML'de).
- `STORE_LISTING.md` — mağaza metinleri, veri güvenliği ve içerik derecelendirme yanıtları.

**Veri sorumlusu:** Runterya (bireysel geliştirici) · Ankara, Türkiye ·
`runterya@proton.me` (her üç metinde de aynı bilgiler yazılı).

### Uygulama içi erişim
Mağaza politikası gereği metinlerin web'de yayımlanması yeterlidir; ancak kullanıcı
uygulamadan çıkmadan okuyabilsin diye **Ayarlar → Yasal** bölümü eklendi
(`src/app/settings.tsx`):

- Gizlilik Politikası → `privacy.html`
- KVKK Aydınlatma Metni → `kvkk.html`
- Kullanım Şartları → `terms.html`
- İletişim → `mailto:runterya@proton.me`

Sayfalar `expo-web-browser` (`openBrowserAsync`, page-sheet) ile uygulama içinde açılır.
Bu bölüm yalnızca JS değişikliğidir; OTA ile yayınlanabilir.

### Yayın öncesi kalan iş (senin tarafında)
1. Sayfaları yayına al (içerik değiştiyse):
   ```bash
   gh workflow run pages.yml
   ```
   Ardından üç URL'nin de tarayıcıda açıldığını doğrula (404 olmamalı):
   `/privacy.html`, `/kvkk.html`, `/terms.html`.
2. Play Console → Mağaza girişi → **İletişim e-postası**: `runterya@proton.me`.

---

## 6. İmzalama ve AAB üretimi

Play, **AAB (Android App Bundle)** ister; mevcut GitHub Actions iş akışı APK üretir
(GitHub Releases için). Play yüklemesi için:

```bash
# 1) Sürüm/versionCode'u artır (yerel çalışma kopyasında)
$b = git rev-list --count HEAD
node scripts/version.mjs apply "1.3.$b" --build $b

# 2) AAB üret (EAS)
npx eas-cli build --platform android --profile production

# 3) Üretim sonrası yerel sürüm değişikliklerini geri al (commit etmeyin)
git checkout -- app.json package.json desktop
```

- Profil `production` → `buildType: app-bundle` (doğru).
- Play Console'da **Play App Signing** açık olmalı: yüklediğiniz AAB'nin imzasını Google
  yönetir, siz "upload key" ile imzalarsınız. EAS ilk derlemede keystore oluşturur —
  **`eas credentials` çıktısını ve keystore'u yedekleyin**; kaybederseniz yeni sürüm
  yükleyemezsiniz.
- `versionCode` her yüklemede **artmalıdır**. `app.json` içindeki `versionCode` (şu an 274)
  yalnızca baseline'dır; yukarıdaki adım commit sayısını yazar.
- `package` adı **`com.runterya.music`** ilk yüklemeden sonra **değiştirilemez**.
  `google-services.json` bu paket adıyla eşleşmeli (eşleşiyor).
- `runtimeVersion: "1.3"` → OTA güncellemeleri bu native sürüm hattına gider. Yeni bir
  native modül eklemediğiniz sürece **değiştirmeyin**.

> Not: Play'e yüklenen AAB ile GitHub Releases'teki APK aynı kaynaktan üretilir; ancak
> **Play sürümü ile OTA ayrı şeylerdir**. OTA, Play'in sürüm numarasını değiştirmez;
> bu yüzden ayda bir kez Play'e de yeni sürüm yükleyin.

---

## 7. Play Console kurulumu (adım adım)

1. **Uygulama oluştur**
   - Ad: `RunMusic`
   - Varsayılan dil: **Türkçe (tr-TR)**
   - Uygulama veya oyun: **Uygulama**
   - Ücretsiz/ücretli: **Ücretsiz**
2. **Uygulama içeriği** (Dashboard → "Uygulama içeriği")
   - Gizlilik politikası: `https://runteryaa.github.io/RunMusic/privacy.html`
   - Reklamlar: **Hayır**
   - Uygulama erişimi: tüm işlevler kısıtlama olmadan kullanılabiliyorsa "Tüm işlevler
     kısıtlanmamış"; giriş gerektiren bir bölüm yok.
   - İçerik derecelendirmesi: IARC anketi (`STORE_LISTING.md` yanıtları).
   - Hedef kitle: **13+**, çocuklara yönelik değil.
   - Haber uygulaması / COVID / devlet: **Hayır**.
   - Veri güvenliği: `STORE_LISTING.md` tablosu.
   - **Reklam kimliği beyanı:** AD_ID kullanılmıyor.
3. **Mağaza girişi**
   - `STORE_LISTING.md` metinleri, 512×512 simge, 1024×500 öne çıkan grafik,
     en az 2 telefon ekran görüntüsü.
   - İletişim e-postası + web sitesi + gizlilik URL'si.
4. **Kapalı test**
   - Test ve yayınla → Test → Kapalı test → yeni sürüm → AAB yükle.
   - Testçi listesi oluştur (12+ kişi, e-posta listesi veya Google Grubu).
   - Testçilere **"14 gün boyunca katılımı bırakmayın"** talimatını iletin.
5. **Üretim erişimi başvurusu**
   - 14 gün dolunca Dashboard → "Üretim erişimi için başvur".
   - Test geri bildirimlerini özetleyin; hangi hataları düzelttiğinizi yazın.
6. **Üretim yayını**
   - Kademeli yayın önerilir: %20 → %50 → %100.
   - Yayın öncesi **ön inceleme raporu**nu (pre-launch report) mutlaka inceleyin:
     çökme, erişilebilirlik, güvenlik uyarıları burada çıkar.

---

## 8. İnceleme riskleri ve azaltma

| Risk | Durum / öneri |
|---|---|
| **Telif hakkı / içerik indirme** | Depoda `examples/youtube-extension` var ve uygulama eklenti ile indirme yapabiliyor. Google'ın Fikri Mülkiyet politikası bu tür işlevleri kaldırabilir. Eklentiler **varsayılan kapalı** (iyi), mağaza metninde indirme vaadi **yok** (iyi). Yine de örnek YouTube eklentisini herkese açık Pages yayınından kaldırmanız veya en azından mağaza metinlerinde hiç anmamanız önerilir. |
| **WebView içinde serbest gezinme** | Eklentiler yalnızca kullanıcı eklediğinde yüklenir. İnceleme sırasında "extensions" sekmesi kapalı görünecektir. |
| **Arka plan konum / BLE** | Konum izinleri kaldırıldı; BLE `neverForLocation` gerektirmeyecek şekilde `minSdk 31`. |
| **Veri güvenliği tutarsızlığı** | Crashlytics var; formda veri toplandığı beyan edilmeli. "Hiç veri toplanmıyor" seçilmemeli. |
| **Mağaza metni ile uygulama uyuşmazlığı** | Artık reklam yok; "reklamsız" ifadesi doğru. |
| **minSdk 31** | Android 11 ve altı cihazlar uygulamayı kuramaz. Play bunu otomatik olarak uyumlu cihazlarla sınırlar; sorun değil. |
| **Hassas izin beyanı** | Kalan izinler arasında beyan gerektiren (konum, SMS, arama, tüm dosyalar) yok. |

---

## 9. Yayın sonrası bakım

- OTA (`eas update --branch production`) yalnızca JS değişikliklerini iletir; native modül,
  izin veya SDK değişikliğinde **yeni AAB** gerekir (runtimeVersion değişmezse OTA eski
  kurulumlara da gider).
- Play'de "Neler yeni" metnini her sürümde güncelleyin (`STORE_LISTING.md` şablonu).
- Crashlytics panelini haftalık kontrol edin; çökme oranı %1'in üzerindeyse yayını durdurun.
- Gizlilik politikasını, veri uygulamaları değiştiğinde (yeni SDK, yeni bağlantı, reklam)
  güncelleyip Pages'i yeniden yayınlayın.
