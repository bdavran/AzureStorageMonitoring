# StorageKeeper Monitor: Deneme kurulumu

Bu sürüm (0.2.1) uzaktan okumanın ortamınızda çalışıp çalışmadığını gösterir. Geçmiş, grafik ve e-posta henüz yoktur.

İki parça vardır:

- **Betik:** bir yönetim sunucusunda çalışır, diskleri uzaktan okur.
- **Eklenti:** sonucu Azure DevOps'ta gösterir.

Betik sunucularda hiçbir şeyi değiştirmez ve pipeline başlatmaz.

## Gerekenler

- Azure DevOps Server 2020 veya üstü
- Windows PowerShell 5.1 bulunan, etki alanına üye bir yönetim sunucusu. Üzerinde build agent'ı olmaması önerilir.
- Hedef sunucularda WinRM açık olmalıdır (TCP 5985).
- Betiği çalıştıran hesap hedef sunucularda disk bilgisini okuyabilmeli ve Azure DevOps'ta agent havuzlarını görebilmelidir.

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
| `WinRM did not answer` | WinRM kapalı, güvenlik duvarı engelliyor veya sunucu kapalı. |
| `Server is not in a trusted domain` | Sunucu başka bir etki alanında. Tam adını `additionalServers` listesine, kısa adını `excludeServers` listesine ekleyin. |
| `Publish` FAILED, 404 | Eklenti o koleksiyonda kurulu değil. |
| `Publish` FAILED, 401 veya 403 | Hesap eklentinin verisine yazamıyor. Mesajın tamamını iletin. |
| Ekranda `The data could not be read` | Betik yazdı ama eklenti okuyamıyor. Mesajın tamamını iletin. |

## Kaldırma

Eklentiyi koleksiyondan kaldırın ve `C:\StorageMonitor` klasörünü silin. Sunucularda başka iz kalmaz.
