# StorageKeeper Monitor: Deneme kurulumu

Bu sürüm (0.3.3) uzaktan okumanın ortamınızda çalışıp çalışmadığını gösterir. Geçmiş, grafik ve e-posta henüz yoktur.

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

**Linux sunucular** SSH (TCP 22) ile okunur, kurulumu 5. bölümdedir. SSH ayarlanmamışsa bağlantı denenmez, varsa disk pipeline'ının sonucu gösterilir ve `-Check` çıktısında `INFO` satırında yazar.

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

Koleksiyonun ana sayfasında sol alttaki **Collection settings** bağlantısına girin, **Extensions** başlığı altında **Storage Monitor** sayfasını açın. Ekran projelerin menüsünde görünmez. Aynı diskler görünmelidir.

Zamanlanmış görev kurulana kadar betik kendiliğinden çalışmaz. 3 saat sonra sunucular "No recent data" olur.

## 5. Linux sunucuları ekleyin (isteğe bağlı)

Yönetim sunucusunda OpenSSH istemcisi gerekir (`ssh -V` ile bakın). Windows Server 2019 ve sonrasında isteğe bağlı Windows özelliği olarak kurulabilir.

**Anahtarı oluşturun.** Yönetim sunucusunda, betiği çalıştıracak hesapla açılmış PowerShell'de çalıştırın. Parola sorusunu iki kez Enter ile boş geçin:

```powershell
ssh-keygen -t ed25519 -f C:\StorageMonitor\linux_key
```

```powershell
Get-Content C:\StorageMonitor\linux_key.pub
```

`linux_key` dosyası gizlidir, kimseyle paylaşmayın. Linux tarafına yalnızca `linux_key.pub` içeriği gider.

**Her Linux sunucuda** yalnızca disk listesini alabilen bir kullanıcı açın. `ANAHTAR` yerine `linux_key.pub` içeriğini yazın:

```bash
sudo useradd --create-home --shell /bin/sh storagemonitor
```

```bash
sudo usermod --password '*' storagemonitor
```

```bash
sudo install -d -m 700 -o storagemonitor -g storagemonitor /home/storagemonitor/.ssh
```

```bash
echo 'restrict,command="env LC_ALL=C df -kPl -x tmpfs -x devtmpfs -x squashfs -x iso9660" ANAHTAR' | sudo tee /home/storagemonitor/.ssh/authorized_keys
```

```bash
sudo chown storagemonitor: /home/storagemonitor/.ssh/authorized_keys
```

`restrict,command=...` sayesinde anahtar başkasının eline geçse bile yalnızca disk listesini verir. Kullanıcıya parola tanımlanmaz ve `sudo` yetkisi verilmez.

**Ayar dosyasına ekleyin:**

```json
"sshUser": "storagemonitor",
"sshKeyFile": "linux_key"
```

Sonra `-Check` komutunu yeniden çalıştırın. İlk bağlantıda sunucunun kimliği `known_hosts` dosyasına yazılır, sonradan değişirse betik o sunucuyu okumaz ve bildirir. Linux'ta `Total` değeri root'a ayrılan alanı içermez, böylece yüzde `df` ile aynı çıkar.

## 6. Otomatik ölçümü ve "Measure now" düğmesini açın

`-Check` sorunsuz çalıştıktan sonra, yönetici olarak açılmış PowerShell'de:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\StorageMonitor\Install-Task.ps1
```

Windows, sunucuları okuyacak hesabı ve parolasını sorar. Parola Görev Zamanlayıcı'da saklanır, bu ürünün dosyalarına yazılmaz. SSH kullanıyorsanız anahtarı oluşturan hesabı girin.

"Storage Monitor" görevi dakikada bir çalışır, ama yalnızca şu durumlarda ölçer:

- Son ölçümden bu yana `intervalMinutes` geçtiyse (varsayılan 60).
- Ekranda **Measure now** düğmesine basıldıysa. Sonuç genellikle 2 dakika içinde gelir. İki ölçüm arasında en az 5 dakika bırakılır, bu yüzden yeni bir ölçümden hemen sonra 7 dakikayı bulabilir.

Düğme yalnızca eklentinin kendi veri alanına bir istek numarası yazar. Ekrandan komut veya sunucu adı gönderilemez.

## Sorun giderme

| Mesaj | Anlamı ve çözümü |
|---|---|
| `Find servers` FAILED, 401 | Hesap Azure DevOps'a giriş yapamıyor. |
| `Find servers` FAILED, sunucu bulunamadı | Hesap havuzları göremiyor. Agent pools → Security altında Reader rolü verin. |
| `Azure DevOps has not answered within 60 seconds` | Uzun süre kullanılmayan Azure DevOps ilk isteğe geç yanıt verebilir. Betik üç kez dener, beklemek yeterlidir. |
| `Agent pool ... was not found` | Havuz adı yanlış veya hesap o havuzu göremiyor. |
| `Server name cannot be resolved` | Sunucu adı DNS'te yok. Sunucu kaldırılmış olabilir. Linux sunucular DNS'e kayıtlı olmayabilir: DNS kaydı ekleyin veya yönetim sunucusunun `hosts` dosyasına yazın. |
| `Access denied` | Hesap o sunucuda disk bilgisini okuyamıyor. |
| `WinRM and WMI did not answer` | İki port da kapalı veya sunucu kapalı. WinRM'i grup ilkesi ile açın. |
| `SSH did not answer` | Port 22 kapalı veya sunucu kapalı. |
| `SSH key cannot be used` | Anahtarı başka hesap okuyor veya betiği çalıştıran hesap okuyamıyor. Anahtarı o hesapla yeniden oluşturun. |
| `SSH client not found` | Yönetim sunucusunda OpenSSH istemcisi kurulu değil. |
| `Server identity has changed` | Linux sunucu yeniden kurulmuş olabilir. Doğruladıktan sonra `known_hosts` dosyasından o sunucunun satırını silin. |
| Ekranda `The collector has not answered for 10 minutes` | "Storage Monitor" görevi çalışmıyor. Görev Zamanlayıcı'da kontrol edin, hesabın "Log on as a batch job" yetkisi olmalıdır. |
| `Timed out` | Sunucu yanıt vermedi. WMI'da port 135 açık ama dinamik RPC portları kapalı olabilir. |
| `Server is not in a trusted domain` | Sunucu başka bir etki alanında. Tam adını `additionalServers` listesine, kısa adını `excludeServers` listesine ekleyin. |
| `Publish` FAILED, 404 | Eklenti o koleksiyonda kurulu değil. |
| `Publish` FAILED, 401 veya 403 | Hesap eklentinin verisine yazamıyor. Mesajın tamamını iletin. |
| Ekranda `The data could not be read` | Betik yazdı ama eklenti okuyamıyor. Mesajın tamamını iletin. |

## Kaldırma

Eklentiyi koleksiyondan kaldırın, "Storage Monitor" görevini ve `C:\StorageMonitor` klasörünü silin. Linux sunucularda açtıysanız `storagemonitor` kullanıcısını da silin. Sunucularda başka iz kalmaz.
