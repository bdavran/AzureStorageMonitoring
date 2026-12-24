# StorageKeeper Monitor — Tasarım

Tarih: 2026-12-23 · Durum: geçersiz (2026-12-24). Yerine [uzaktan okuma tasarımı](2026-12-24-remote-collector-design.md) geçti.

Kaynak proje: [AzureDevopsStoragekeeper](https://github.com/bdavran/AzureDevopsStoragekeeper) (v1.4.0, commit `45846c6`)

Bu belgede **[K]** proje sahibinin kararını, **[Ö]** onun adına verilmiş ve değiştirilebilecek kararı gösterir.

## 1. Amaç

- **[K]** StorageKeeper'ın yalnızca izleme yapan sürümü.
- **[K]** Ayrı kimlikli yeni bir eklenti. Ölçüm ve bağlantı kodu kaynaktan alınır, silme kodu taşınmaz.
- **[Ö]** Kullanıcı, self-hosted agent sunucularından sorumlu DevOps yöneticisidir. Ekran şu üç soruya cevap verir: Hangi disk doluyor? Ne zaman dolar? Alanı ne kaplıyor?

"Neden ayrı bir sürüm gerekli?" sorusu cevaplanmadı. Bu belge, amacın disk dolmadan haber almak olduğunu varsayar. Amaç yalnızca güvenlik onayı almaksa bölüm 6 (geçmiş) ve bölüm 7 (uyarı) çıkarılabilir.

## 2. Hedefler ve sınırlar

**Hedefler**
- Sunucudaki bütün sabit diskleri göstermek.
- Log klasörleri, `_work`, dump dosyaları ve pipeline artifact'larının boyutunu göstermek.
- 90 günlük geçmiş ve tahmini dolma süresi.
- Kritik diskte Azure DevOps'un kendi e-posta bildirimi.

**Kapsam dışı**
- Dosya veya build silmek, "silinebilir alan" hesabı, saklama kuralları.
- Ekrandan tarama başlatmak (gerekçesi bölüm 4'te).
- Teams, Slack veya webhook bildirimi.
- Azure Storage hesaplarını izlemek.

**Olursa başarısız sayılır**
- Ölçülemeyen bir şeyin sağlıklı görünmesi.
- Eski verinin güncel gibi görünmesi.
- Pakette silme yapabilen kod bulunması.

## 3. Değerlendirilen yaklaşımlar

**Ürün**

| Yaklaşım | Artısı | Eksisi |
|---|---|---|
| **Ayrı eklenti (seçilen, [K])** | Silme kodu yok, yetkisi dar, eskisiyle yan yana kurulur | Ortak kod iki repoda yaşar |
| Mevcut eklentiye "yalnızca izle" ayarı | En az iş | Silme kodu ve yetkisi pakette kalır |
| Repoyu kopyalayıp silmeyi çıkarmak | Hızlı başlangıç | Karar motoru ve ekranlar silme üzerine kurulu, çoğu atılır |

**Ölçümün ekrana ulaşması**

| Yaklaşım | Artısı | Eksisi |
|---|---|---|
| **Build eki + sunucuda geçmiş dosyası (seçilen, [Ö])** | Görev Azure DevOps'a yazma yetkisi istemez | Agent yeniden kurulursa o sunucunun geçmişi sıfırlanır |
| Eklenti veri deposuna yazmak (kaynağın yöntemi) | Tek çağrıda bütün veri | Build kimliğinin buraya yazabildiğini doğrulayan resmî belge bulunamadı |
| Ayrı veritabanı veya servis | En güçlü geçmiş | Kurulacak ve işletilecek ek altyapı |

## 4. Mimari

```
Zamanlanmış pipeline (4 saatte bir, sunucu başına bir job)
  └─ StorageKeeperMonitor@1
       ├─ diskleri ve klasörleri ölçer
       ├─ geçmiş dosyasını günceller (agent ana klasöründe)
       └─ snapshot JSON'unu build eki olarak yükler
Hub (Pipelines → Storage Monitor)
  └─ son çalışmaların eklerini okur, en güncel durumu gösterir
```

- **Kimlik:** publisher `storagekeeper`, eklenti `storagekeeper-monitor`, görev `StorageKeeperMonitor@1`, yeni GUID. Eskisiyle çakışmaz.
- **Yetki:** yalnızca `vso.build` ve `vso.agentpools`. İkisi de okuma yetkisidir. Build başlatmak `vso.build_execute` istediği için ekranda "Şimdi tara" düğmesi yoktur, yerine pipeline sayfasına bağlantı bulunur.
- **Yer:** yalnızca proje içindeki Pipelines menüsü. Bütün sunucular tek bir izleme pipeline'ında toplanır.
- **Teknoloji:** kaynakla aynı. Hub için React 18, TypeScript, Vite, Fluent UI. Görev için TypeScript, `Node20_1` ve `Node16`, en düşük agent sürümü 2.206.1.
- **Ortam:** Azure DevOps Services ve Azure DevOps Server 2020 veya üstü.
- **Dil [Ö]:** kaynaktaki gibi ekran İngilizce, belgeler Türkçe.

### Kaynaktan alınacaklar
Disk okuma, klasör gezme, desen eşleştirme, log yazma, SDK başlatma, token yenileme, REST istemcisinin okuma kısmı, artifact listeleme, tema, ikonlar, VSIX paketleme betiği.

### Alınmayacaklar
Saklama motorları, Dry Run ekranı, politika paneli, silme onayı, canlı konsol, build silme ve başlatma çağrıları, PAT bağlantı penceresi. Örnek veri yalnızca yerel geliştirmede kullanılır, pakete girmez.

## 5. Ölçüm

Görev girdileri:

| Girdi | Varsayılan | Anlamı |
|---|---|---|
| `logPaths` | boş | İzlenecek klasörler, satır satır. `%ENV%`, `$(Var)` ve UNC desteklenir |
| `includeWorkFolder` | `true` | `_work` altındaki her klasörün boyutu |
| `includeDumps` | `true` | `_work` ve `dumpPaths` içindeki dump ve test sonucu dosyaları |
| `dumpPaths` | boş | Ek dump klasörleri |
| `warningFreePercent` | `15` | Uyarı eşiği |
| `criticalFreePercent` | `10` | Kritik eşik |
| `failOnCritical` | `true` | Kritik diskte job'ı başarısız yap |
| `realertHours` | `24` | Aynı disk için yeniden bildirim aralığı |
| `scanTimeoutMinutes` | `10` | Klasör taramasının toplam süre sınırı |

Kritik eşik uyarı eşiğinden büyükse veya değerler 0–100 dışındaysa görev ölçüm yapmadan, açık bir hata mesajıyla durur.

**Diskler:** Windows'ta bütün sabit sürücüler, Linux'ta gerçek dosya sistemleri otomatik bulunur. Sanal dosya sistemleri (tmpfs, overlay vb.) atlanır. Önce diskler ölçülür, böylece uzun klasör taraması disk sonucunu engellemez.

**Klasörler:** toplam boyut, dosya sayısı, en eski ve en yeni dosya tarihi, en büyük 10 alt klasör, en büyük 10 dosya. Sembolik bağlantılar izlenmez. Dump dosyaları `_work` içinde de bulunabildiği için bu iki toplam birbirine eklenmez.

**Dürüst hata kuralları**
- Okunamayan disk `unknown` olur ve değerleri `null` kalır. Asla %100 boş sayılmaz.
- Okunamayan alt klasör sayılır ve sonuç `incomplete` işaretlenir.
- Süre dolarsa o ana kadarki sonuç `incomplete` olarak gönderilir.
- Olmayan klasör `missing` olur. Hata değildir.
- Hiçbir disk ölçülemezse görev başarısız olur.

## 6. Veri ve geçmiş

Build ekinin türü `storagekeeper.monitor.snapshot`, adı `<sunucu>.json`. İçeriği:

- `schemaVersion`, sunucu, agent, havuz, işletim sistemi, ölçüm zamanı (UTC)
- `disks[]`: yol, toplam, boş, boş yüzde, durum, `history[]`
- `folders[]`: tür, yol, boyutlar, en büyük alt klasör ve dosyalar, `incomplete`, `missing`, okunamayan sayısı
- `thresholds`: kullanılan eşikler. Ekran rengini buradan alır, ikinci bir eşik ayarı yoktur

**Geçmiş dosyası:** `$(Agent.HomeDirectory)/_storagemonitor/state.json`. Disk başına günde bir nokta (günün son ölçümü), en fazla 90 gün. `_work` dışında durur, böylece eski StorageKeeper onu temizleyemez. Önce geçici dosyaya, sonra yeniden adlandırarak yazılır. Bozuksa yedeği alınır ve geçmiş uyarıyla yeniden başlar. Yazılamazsa ölçüm yine gönderilir ve ekranda "geçmiş tutulamıyor" yazar.

**Tahmin:** son 14 günün günlük noktalarına doğrusal eğilim uygulanır. En az 5 nokta gerekir. Disk büyümüyorsa veya sonuç 365 günü aşıyorsa tahmin gösterilmez.

**Gizlilik:** ekler dosya yolu ve adı içerir, projede build görebilen herkes okuyabilir. Dosya içeriği hiç okunmaz.

## 7. Uyarı

Ek servis veya gizli anahtar kullanılmaz. Azure DevOps'un kendi "build failed" bildirimi kullanılır.

- Disk kritik eşiğe yeni indiyse job başarısız olur ve bildirim gider.
- Kritik kaldığı sürece ara çalışmalar "succeeded with issues" biter. `realertHours` dolunca yeniden başarısız olur.
- Uyarı eşiği yalnızca "succeeded with issues" üretir.
- Snapshot her durumda job sonucu belirlenmeden önce yüklenir.
- Son bildirim zamanı geçmiş dosyasında tutulur. Dosya yazılamıyorsa her kritik çalışmada bildirim gider.

Zamanlanmış pipeline'da e-postanın ekibe gitmesi için Project Settings → Notifications'ta abonelik gerekir. Azure DevOps Server'da ayrıca SMTP ayarlı olmalıdır. Kurulum rehberi ikisini de anlatır.

**Bilinen sınır:** agent kapalıysa görev çalışmaz ve bildirim göndermez. Bu durum yalnızca ekranda görünür.

## 8. Ekran

```
Storage Monitor                     Pipeline: storage-monitor ↗   [Refresh]
 1 Critical   1 Warning   1 No recent data   5 Healthy
[Servers] [Folders] [Artifacts] [Setup]
──────────────────────────────────────────────────────────────────────────
SERVER        DISK  USAGE              FREE           30 DAYS  FULL IN  MEASURED
PROD-WEB-01   D:    ██████████████░    6.2%  31 GB    ▁▂▄▆█    ~4 d     1 h ago
● Critical    C:    ████████░░░░░░░    48%   96 GB    ▃▃▃▃▃    —        1 h ago
BUILD-02      C:    last known 22% free                                 3 d ago
○ No recent data · agent offline
```

- **Servers:** kötüden iyiye sıralı. Sıra: Critical, No recent data, Unknown, Warning, Healthy. Satır açılınca 90 günlük grafik ve o sunucunun klasörleri görünür.
- **Folders:** bütün sunuculardaki klasörler, boyuta göre sıralı. Eksik ölçümde boyutun önüne "at least" gelir.
- **Artifacts:** son 80 tamamlanmış build'in artifact boyutları, pipeline'a göre toplu. "Last 80 builds" ibaresi ve boyutu bilinmeyenlerin sayısı görünür.
- **Setup:** izleme pipeline'ı seçimi, veri kaç saat sonra eski sayılsın ayarı (varsayılan 10), kopyalanabilir YAML.

**Verinin okunması**
- Pipeline'ın son 50 çalışması yeniden eskiye taranır. Çalışan ve bekleyen build'ler de dahildir, çünkü kapalı tek bir agent bütün çalışmayı bitmemiş gösterebilir.
- Her sunucu için ilk bulunan snapshot kullanılır. Bilinen bütün sunucular bulununca tarama durur.
- Görülen sunucuların listesi, seçilen pipeline ve süre ayarı eklenti deposunda proje bazında tutulur. Bunu görev değil, ekranı açan kullanıcının oturumu yazar.
- Listede olup verisi bulunamayan sunucu "No recent data" görünür. Kapatılan sunucu listeden elle çıkarılır.
- Bir çağrı başarısız olursa hata ekranda gösterilir. Eldeki diğer veri kaybolmaz.

Durumlar renk, ikon ve metinle birlikte verilir. Klavye kullanımı ve tasarım değerleri kaynağın `DESIGN.md` ve `AGENTS.md` kurallarına uyar.

## 9. Pipeline

Örnek YAML'da sunucular bir parametre listesidir. Her sunucu için `Agent.Name` ile o makineye sabitlenen ayrı bir job üretilir. Zamanlama 4 saatte bir ve `always: true`. `checkout: none` kullanılır.

## 10. Test ve kabul

- Birim testleri: disk çıktısı ayrıştırma, okunamayan disk ve klasör, süre aşımı, geçmiş birleştirme, bozuk dosya, tahmin, bildirim tekrarı, en güncel snapshot seçimi, eski veri.
- **Salt okunurluk testi:** görev ve hub kaynağında dosya silme çağrısı veya `DELETE` isteği bulunursa test düşer. Manifestte iki okuma yetkisi dışında bir yetki varsa da düşer.
- Ekran, örnek veriyle tarayıcıda kontrol edilir.
- Kabul: VSIX paketi üretilir, testler geçer ve paket gerçek bir Azure DevOps ortamında en az bir sunucuda ölçüm gösterir.

## 11. Riskler ve yapım sırası

Gerçek ortamda denenmeden kesinleşmeyecek noktalar:

1. Hub'ın `vso.build` yetkisiyle build eklerini okuyabilmesi.
2. Henüz bitmemiş çalışmanın eklerinin okunabilmesi.
3. Agent hesabının kendi ana klasörüne yazabilmesi.
4. Hub'ın ek yetki istemeden kendi ayarlarını eklenti deposuna kaydedebilmesi.

Bu yüzden ilk adım, tek disk ölçen ve onu ekranda gösteren küçük bir VSIX'tir. Proje sahibi bunu kendi ortamına kurup dener. İlk madde başarısız olursa veri yolu yeniden seçilir. Sonraki sıra: tam ölçüm, geçmiş ve uyarı, ekranlar, belgeler.

## 12. Yapana bırakılanlar

Dosya düzeni, grafik çizimi, klasör gezmenin eşzamanlılığı, bileşen adları ve test verilerinin biçimi.
