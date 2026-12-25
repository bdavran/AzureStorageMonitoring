# StorageKeeper Monitor — Uzaktan Okuma Tasarımı

Tarih: 2026-12-24 · Durum: onaylandı (2026-12-24)

Bu belge [2026-12-23 tasarımının](2026-12-23-storagekeeper-monitor-design.md) yerine geçer. O tasarım her sunucuda pipeline job'ı çalıştırıyordu.

**[K]** proje sahibinin kararını, **[Ö]** onun adına verilmiş ve değiştirilebilecek kararı gösterir.

## 1. Amaç

Proje sahibi bugün kalan disk alanını, bütün agent havuzlarında tek tek pipeline çalıştırarak inceliyor.

- **[K]** Diskler pipeline çalıştırmadan izlenecek.
- **[K]** Diskleri tek bir sunucu uzaktan okuyacak.
- **[K]** Sonuç Azure DevOps ekranında da görünecek.
- **[Ö]** "Ekranda da" sözü, ekranın e-posta raporuna ek olduğu şeklinde yorumlandı. İkisi de yapılacak.
- **[K]** Yalnızca izleme. Hiçbir dosya veya build silinmez.

Ortam: Azure DevOps Server (şirket içi). **[K]** Bütün Windows sunucular aynı etki alanındadır. Bazı agent'lar Linux'tadır (2026-12-25 düzeltmesi): bunlar SSH ile okunur. Tek komut pipeline'daki `df` sorgusudur, anahtar `authorized_keys` içinde bu komuta kısıtlanır.

**[K]** Ekrandaki "Measure now" düğmesi (2026-12-25): sayfa `_request` belgesine rastgele bir numara yazar. Zamanlanmış görev betiği dakikada bir `-Scheduled` ile başlatır; süre dolmuşsa veya yanıtlanmamış bir istek varsa ölçer ve numarayı `_summary.handledRequest` alanına yazar. Saatler yerine numaralar karşılaştırılır. Ölçümler arasında en az 5 dakika bırakılır. Bunun için manifest izni `vso.extension.data_write` oldu.

**[K]** WinRM'i kapalı sunucularda sırayla WMI/DCOM ve mevcut disk pipeline'ının son sonucu kullanılır. Pipeline sonucu kendi ölçüm tarihini korur, eskiyse güncel sayılmaz ve yalnızca yüzde içerir. Kullanılan yol belgede `source` alanında tutulur.

Mevcut pipeline ölçümü agent'ların kullanıcı yeteneklerine (`DiskDetails`, `DiskStatus`, `DiskMeasuredAt`, `ServerIP`) yazıyor. Betik `DiskDetails` ve `DiskMeasuredAt` değerlerini yalnızca okur, değiştirmez. İkisi yan yana çalışabilir.

## 2. Hedefler ve sınırlar

**Hedefler**
- Bütün Windows agent sunucularının sabit disklerini saatte bir ölçmek.
- Kötüden iyiye sıralı tek bir ekran, 90 günlük geçmiş ve tahmini dolma süresi.
- Günlük e-posta raporu ve yeni sorunlarda ayrı e-posta.

**İlk sürümde yok [Ö]**
- Klasör boyutları (log, `_work`, dump). Uzaktan taramak sunucuyu yorar ve daha geniş yetki ister.
- Artifact boyutları.
- Linux sunucuların ölçümü. Ekranda "Not supported" olarak listelenirler.
- Ekrandan ölçüm başlatmak. Ekran yalnızca okur.
- Azure DevOps Services (bulut) desteği.

**Olursa başarısız sayılır**
- Ulaşılamayan sunucunun veya okunamayan diskin sağlıklı görünmesi.
- Eski verinin güncel gibi görünmesi.
- Betiğin hedef sunucularda herhangi bir şeyi değiştirmesi.

## 3. Yaklaşımlar

**Diskleri okuma**

| Yaklaşım | Artısı | Eksisi |
|---|---|---|
| **Tek sunucudan uzaktan okuma (seçilen, [K])** | Agent'ları meşgul etmez, agent kapalıyken de ölçer | WinRM ve yetkili hesap ister |
| Her sunucuda zamanlanmış görev | WinRM gerekmez | Her sunucuya ayrı kurulum |
| Mevcut izleme aracı (Zabbix, PRTG, SCOM) | Geliştirme gerekmez | Azure DevOps içinde görünmez |

**Sonucu gösterme**

| Yaklaşım | Artısı | Eksisi |
|---|---|---|
| **Eklentinin veri deposu + e-posta (seçilen, [K])** | Ek veritabanı yok, eski StorageKeeper da aynı depoyu kullanıyor | Yazma izni bu sunucuda denenmeli |
| Git reposunda JSON | Yazma yolu daha bilinen | Her ölçüm bir commit üretir, eklenti kod okuma yetkisi ister |
| Yalnızca e-posta | En az iş | Ekran ve grafik yok |

Veri deposuna yazma denemede başarısız olursa ikinci yola geçilir. Ölçüm ve e-posta bundan etkilenmez.

## 4. Mimari

```
Yönetim sunucusu · Görev Zamanlayıcı, saatte bir
  └─ StorageMonitor.ps1
       ├─ agent havuzlarından sunucu listesini alır  (Azure DevOps REST, okuma)
       ├─ her sunucunun disklerini okur              (WinRM, yoksa WMI/DCOM, okuma)
       ├─ geçmişi ve son bildirimleri günceller      (yerel state.json)
       ├─ sonucu eklentinin veri deposuna yazar      (Azure DevOps REST)
       └─ gerekiyorsa e-posta gönderir               (SMTP)
Azure DevOps · Collection settings → Extensions → Storage Monitor   [K] 2026-12-25
  └─ veri deposunu okur ve gösterir
```

- **Betik:** Windows PowerShell 5.1. Windows Server'da hazır gelir, ek modül gerekmez.
- **Kimlik:** Görev Zamanlayıcı'daki Windows hesabı hem sunuculara hem Azure DevOps'a bağlanır. Mümkünse gMSA. Ayar dosyasında parola veya PAT bulunmaz.
- **Eklenti:** yalnızca ekrandır, pipeline görevi içermez. `vso.build` ve `vso.agentpools` yetkileri kaldırılır. Kendi verisini okumak ayrı yetki isterse yalnızca `vso.extension.data` (okuma) eklenir. (2026-12-25'te düğme için `vso.extension.data_write` oldu.)
- **Kurulum yeri:** eklenti tek bir koleksiyona kurulur. Azure DevOps Server'da havuzlar sunucu genelinde ortak olduğu için bu yeterlidir. Diğer koleksiyonlarda da görünmesi istenirse aynı eklenti oraya da kurulur ve adresi `publishTo` listesine eklenir.

## 5. Ayarlar

`config.json`, betiğin yanında durur:

| Ayar | Varsayılan | Anlamı |
|---|---|---|
| `collectionUrl` | zorunlu | Havuzların okunacağı koleksiyon |
| `publishTo` | `[collectionUrl]` | Sonucun yazılacağı koleksiyonlar |
| `pools` | boş = hepsi | İzlenecek havuzlar |
| `additionalServers` | boş | Agent olmayan veya başka etki alanındaki sunucular |
| `excludeServers` | boş | İzlenmeyecek sunucular |
| `excludeDisks` | boş | `SUNUCU\E:` biçiminde, izlenmeyecek diskler |
| `warningFreePercent` | `15` | Uyarı eşiği |
| `criticalFreePercent` | `10` | Kritik eşik |
| `timeoutSeconds` | `15` | Sunucu başına süre sınırı |
| `staleAfterHours` | `3` | Ölçüm bundan eskiyse güncel sayılmaz |
| `realertHours` | `24` | Aynı sorun için yeniden e-posta aralığı |
| `dailyReportHour` | `8` | Günlük raporun yerel saati. `null` ise gönderilmez |
| `smtp` | boş = e-posta yok | `server`, `port`, `useSsl`, `from`, `to[]` |

Geçersiz ayar, ölçüm başlamadan açık bir mesajla betiği durdurur. SMTP sunucusu ya kimlik doğrulamasız ya da betiği çalıştıran Windows hesabıyla kullanılır.

## 6. Ölçüm

- **Sunucu listesi:** havuzlardaki agent'ların `Agent.ComputerName` bilgisinden çıkarılır. Aynı makinedeki birden çok agent tek sunucu sayılır. **[K]** Kapalı agent'ın sunucusu ölçülür, devre dışı agent atlanır.
- **Disk:** `Win32_LogicalDisk`, `DriveType=3`. Sunucular paralel okunur.
- **Havuzlar:** okuma, proje sahibinin mevcut disk pipeline'ı ile aynıdır: `poolType=automation`, hosted ve deployment havuzları hariç. Bulunamayan veya okunamayan havuz uyarı üretir, diğerleri okunur. Hiçbir havuz okunamazsa adım başarısız olur. 401, 403 ve 404 hatalarında kullanılan hesap yazılır.
- **IP:** sunucu adının DNS'teki ilk IPv4 adresi.
- **Dolu yüzdesi** pipeline'daki gibi yukarı yuvarlanır. Diskler en doludan başlayarak sıralanır.
- **Liste alınamazsa** önceki listeyle devam edilir ve ekranda uyarı görünür.

**Durumlar**

| Durum | Koşul |
|---|---|
| Critical | Boş alan kritik eşiğin altında |
| Warning | Boş alan uyarı eşiğinin altında |
| Healthy | Diğer ölçülmüş diskler |
| Unknown | Sunucuya ulaşıldı ama disk boyutu okunamadı |
| No recent data | Son başarılı ölçüm `staleAfterHours` değerinden eski veya hiç yok |
| Not supported | Agent'ın işletim sistemi Windows değil |

Ölçülemeyen değer `null` kalır, asla 0 veya %100 sayılmaz. Ulaşılamayan sunucunun son bilinen değeri tarihiyle birlikte gösterilir. Hata nedeni (erişim reddedildi, WinRM yanıt vermiyor, ad çözülemedi) ayrıca yazılır.

## 7. Veri

**Yerel `state.json`:** sunucu listesi, son ölçümler, disk başına günde bir nokta (90 gün), son bildirim zamanları. Önce geçici dosyaya yazılır, sonra yeniden adlandırılır. Bozuksa yedeği alınır ve uyarıyla yeniden başlanır.

**Veri deposu**, `Default` kapsamında tek koleksiyon:
- Sunucu başına bir belge: ad, havuzlar, işletim sistemi, son deneme, son başarılı ölçüm, hata, diskler ve geçmişleri.
- Bir özet belgesi: `schemaVersion`, çalışma zamanı, eşikler, `staleAfterHours`, güncel sunucu listesi, uyarılar. En son yazılır.

Ekran yalnızca özetteki sunucuları gösterir. Listeden çıkan sunucunun belgesi silinmez, yok sayılır.

**Tahmin:** son 14 günün noktalarına doğrusal eğilim uygulanır. En az 5 nokta gerekir. Disk dolmuyorsa veya sonuç 365 günü aşıyorsa tahmin gösterilmez.

**Gizlilik:** eklentinin kurulu olduğu koleksiyonda ekranı açabilen herkes bütün sunucu adlarını ve disk doluluklarını görür.

## 8. E-posta

- **Sorun e-postası:** bir disk kritik olunca veya bir sunucuya üst üste iki çalışmada ulaşılamayınca gider. Aynı çalışmadaki sorunlar tek e-postada toplanır, `realertHours` dolunca yinelenir. İki çalışma kuralı, yeniden başlatılan sunucunun yanlış alarm üretmesini önler.
- **Günlük rapor:** bütün diskler, kötüden iyiye sıralı tablo.
- Gönderilemeyen e-posta gönderilmiş sayılmaz, sonraki çalışmada yeniden denenir.

**Bilinen sınır:** betik hiç çalışmazsa e-posta da gitmez. Bunun iki işareti vardır: günlük rapor gelmez ve ekranda bütün sunucular "No recent data" olur.

## 9. Ekran

```
Storage Monitor                       Measured 12 min ago   [Refresh]
 1 Critical   1 Warning   1 No recent data   5 Healthy
[Search servers…]  [All pools ▾]
─────────────────────────────────────────────────────────────────────
SERVER        DISK  USAGE              FREE          30 DAYS  FULL IN
PROD-WEB-01   D:    ██████████████░    6.2%  31 GB   ▁▂▄▆█    ~4 d
● Critical    C:    ████████░░░░░░░    48%   96 GB   ▃▃▃▃▃    —
BUILD-02      C:    last known 22% free, 3 d ago
○ No recent data · WinRM and WMI did not answer
```

- Sıra: Critical, No recent data, Unknown, Warning, Healthy, Not supported.
- Satır açılınca 90 günlük grafik, havuzlar ve varsa hata nedeni görünür.
- Hiç veri yoksa ekran betiğin nasıl kurulacağını kısaca anlatır.
- Durumlar renk, ikon ve metinle birlikte verilir. Görünüm kaynağın `DESIGN.md` ve `AGENTS.md` kurallarına uyar. Ekran İngilizce, belgeler Türkçedir.
- Ekran ölçüm isteği dışında hiçbir şey yazmaz, Setup sekmesi yoktur. Bütün ayarlar `config.json` dosyasındadır.

## 10. Güvenlik

- Hesap yönetici yapılmaz. Hedeflerde **Remote Management Users** üyeliği ve `root\cimv2` için **Remote Enable** izni verilir. Kurulum rehberi bunu GPO ile dağıtmayı anlatır.
- Azure DevOps'ta havuzları okuma ve eklenti verisine yazma dışında izin gerekmez.
- Betik, üzerinde build agent'ı olmayan bir sunucuda çalışır ve klasörüne yalnızca yöneticiler yazabilir. Aksi halde pipeline çalıştırabilen biri betiği değiştirip hesabı kullanabilir.
- Otomatik test, betikte uzaktan komut çalıştıran, silen veya CIM yöntemi çağıran komut bulunursa düşer. Yazma isteği yalnızca eklentinin kendi veri adresine gidebilir.

## 11. Mevcut koda etkisi

- `tasks/StorageKeeperMonitorTask`, örnek YAML ve build eki okuyan ekran kodu kaldırılır. Git geçmişinde kalırlar.
- Eşik, geçmiş ve bildirim kuralları ile testleri PowerShell'e taşınır.
- Ekranın görünümü ve paketleme betiği kalır. Sürüm 0.2.0 olur.

## 12. Riskler ve yapım sırası

Proje sahibinin ortamında denenmeden kesinleşmeyecek noktalar:

1. Hedef sunucularda WinRM'in açık ve hesabın yetkili olması. **Henüz sonuç alınmadı.**
2. Windows hesabıyla veri deposuna yazılabilmesi.
3. Ekranın bu veriyi okuyabilmesi.
4. Agent bilgisinden bulunan adlarla sunuculara bağlanılabilmesi.

Sıra:

1. **Deneme paketi:** `-Check` seçeneği sunucuları bulur, diskleri okur, sonucu depoya yazar ve her adımı başarılı veya başarısız diye listeler. Yanında verileri düz tabloda gösteren en küçük ekran bulunur. Proje sahibi dener.
2. Geçmiş, bildirim ve e-posta.
3. Asıl ekran.
4. Kurulum rehberi ve son paket.

2. adıma, 1. adımın denemesi geçmeden başlanmaz.

## 13. Test ve kabul

- Betik kuralları Pester ile test edilir: sunucu tekilleştirme, durumlar, ulaşılamayan sunucu, geçmiş, bozuk dosya, bildirim tekrarı, e-posta hatası.
- Ekran testleri Vitest ile yapılır, görünüm örnek veriyle tarayıcıda kontrol edilir.
- Geliştirme ortamı Linux'tur. CIM, SMTP ve Windows PowerShell 5.1 davranışı yalnızca proje sahibinin denemesiyle doğrulanır.
- Kabul: en az iki gerçek sunucunun diskleri, pipeline çalışmadan ekranda ve e-postada görünür.

## 14. Yapana bırakılanlar

Dosya düzeni, grafik çizimi, paralellik ayarı, e-postanın görünümü, log biçimi.
