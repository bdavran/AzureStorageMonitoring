# StorageKeeper Monitor: Deneme kurulumu

Bu sürüm (0.2.3) uzaktan okumanın ortamınızda çalışıp çalışmadığını gösterir. Geçmiş, grafik ve e-posta henüz yoktur.

İki parça vardır:

- **Betik:** bir yönetim sunucusunda çalışır, diskleri uzaktan okur.
- **Eklenti:** sonucu Azure DevOps'ta gösterir.

Betik sunucularda hiçbir şeyi değiştirmez ve pipeline başlatmaz.

## Gerekenler

- Azure DevOps Server 2020 veya üstü
- Windows PowerShell 5.1 bulunan, etki alanına üye bir yönetim sunucusu. Üzerinde build agent'ı olmaması önerilir.
- Hedef sunucularda WinRM (TCP 5985) açık olmalıdır. Kapalıysa yedek yollar denenir, aşağıya bakın.
- Betiği çalıştıran hesap hedef sunucularda disk bilgisini okuyabilmeli ve Azure DevOps'ta agent havuzlarını görebilmelidir.

## Diskler hangi yolla okunur

Betik her sunucuda sırayla şunları dener ve ilk yanıtta durur:

1. **WinRM** (TCP 5985).
2. **WMI/DCOM** (TCP 135 ve dinamik RPC portları, varsayılan 49152-65535). Aynı disk sorgusudur.
3. **Disk pipeline'ının son sonucu.** Pipeline'ın agent kaydına yazdığı `DiskDetails` ve `DiskMeasuredAt` değerleri okunur, sunucuya bağlanılmaz. Yalnızca doluluk yüzdesi vardır, boyut yoktur. Ölçüm tarihi pipeline'ınkidir: 3 saatten eskiyse ekranda "No recent data" yazar ve son bilinen değerler yanında görünür. Güncel kalması için pipeline'ın bu sunucularda çalışmaya devam etmesi gerekir.

**Linux sunucular** uzaktan okunmaz, yalnızca disk pipeline'ının sonucu gösterilir. `-Check` çıktısında `INFO` satırında yazar ve hata sayılmaz.

Kullanılan yol ekranda ölçüm zamanının altında, `-Check` tablosunda `Source` sütununda yazar. Pipeline sonucu gösterilen sunucu `-Check` çıktısında yine `FAILED` görünür, çünkü uzaktan okunamamıştır.

## 1. Eklentiyi kurun

1. `https://<sunucu>/_gallery/manage` adresinde **Upload new extension** ile `.vsix` dosyasını yükleyin.
2. Eklentiyi, ekranı görmek istediğiniz koleksiyona kurun.

## 2. Betiği yerleştirin

1. Zip dosyasını yönetim sunucusunda `C:\` altına açın. `C:\StorageMonitor` klasörü oluşur.
2. `config.sample.json` dosyasını aynı klasöre `config.json` adıyla kopyalayın.
3. `collectionUrl` değerine eklentiyi kurduğunuz koleksiyonun adresini yazın.

Diğer ayarlar isteğe bağlıdır. `pools` boşsa hesabın gördüğü bütün havuzlar okunur. `excludeDisks` değerleri `"SUNUCU/E:"` biçimindedir.

## 3. Çalıştırın

Önce hesabın hangi havuzları gördüğüne bakın. Bu komut hiçbir sunucuya bağlanmaz:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\StorageMonitor\StorageMonitor.ps1 -ListPools
```

Sonra ölçümü çalıştırın:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\StorageMonitor\StorageMonitor.ps1 -Check
```

Her adım `OK` veya `FAILED` ile listelenir, altında disk tablosu görünür. Kapalı agent'ların sunucuları da ölçülür, devre dışı agent'lar atlanır ve `INFO` satırında yazar.

## 4. Ekranı açın

Projede **Pipelines → Storage Monitor** sayfasını açın. Aynı diskler görünmelidir.

Betik kendiliğinden çalışmaz. 3 saat sonra sunucular "No recent data" olur, bu beklenen davranıştır.

## Sorun giderme

| Mesaj | Anlamı ve çözümü |
|---|---|
| `Find servers` FAILED, 401 | Hesap Azure DevOps'a giriş yapamıyor. |
| `Find servers` FAILED, sunucu bulunamadı | Hesap havuzları göremiyor. Agent pools → Security altında Reader rolü verin. |
| `Agent pool ... was not found` | Havuz adı yanlış veya hesap o havuzu göremiyor. |
| `Server name cannot be resolved` | Sunucu adı DNS'te yok. Sunucu kaldırılmış olabilir. |
| `Access denied` | Hesap o sunucuda disk bilgisini okuyamıyor. |
| `WinRM and WMI did not answer` | İki port da kapalı veya sunucu kapalı. WinRM'i grup ilkesi ile açın. |
| `Timed out` | Sunucu yanıt vermedi. WMI'da port 135 açık ama dinamik RPC portları kapalı olabilir. |
| `Server is not in a trusted domain` | Sunucu başka bir etki alanında. Tam adını `additionalServers` listesine, kısa adını `excludeServers` listesine ekleyin. |
| `Publish` FAILED, 404 | Eklenti o koleksiyonda kurulu değil. |
| `Publish` FAILED, 401 veya 403 | Hesap eklentinin verisine yazamıyor. Mesajın tamamını iletin. |
| Ekranda `The data could not be read` | Betik yazdı ama eklenti okuyamıyor. Mesajın tamamını iletin. |

## Kaldırma

Eklentiyi koleksiyondan kaldırın ve `C:\StorageMonitor` klasörünü silin. Sunucularda başka iz kalmaz.
