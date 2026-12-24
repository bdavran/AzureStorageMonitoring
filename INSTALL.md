# StorageKeeper Monitor: Kurulum

Eklenti yalnızca okur. Dosya veya build silmez, build silme izni istemez.

## Gerekenler

- Azure DevOps Server 2020 veya üstü, ya da Azure DevOps Services
- Eklenti kurma yetkisi (Project Collection Administrator)
- 2.206.1 veya daha yeni bir self-hosted agent (Windows veya Linux)

## 1. Paketi yükleyin

**Azure DevOps Server**

1. `https://<sunucu>/_gallery/manage` adresini açın.
2. **Upload new extension** ile `.vsix` dosyasını yükleyin.
3. Eklentiyi açıp **Install** ile koleksiyonunuza kurun.

**Azure DevOps Services**

Bulutta paketin kendi publisher kimliğinizi taşıması gerekir.

1. [Marketplace yönetim sayfasında](https://marketplace.visualstudio.com/manage) bir publisher oluşturun.
2. Paketi kendi kimliğinizle üretin:

   ```bash
   npm run install:all
   ```

   ```bash
   npm run package:vsix -- --publisher <publisher-kimliginiz>
   ```

3. Paketi aynı sayfadan yükleyin ve **Share** ile organizasyonunuza açın. Paket herkese açık yayınlanmaz.
4. **Organization settings → Extensions → Shared** altından kurun.

## 2. İzleme pipeline'ını oluşturun

1. [azure-pipelines.sample.yml](azure-pipelines.sample.yml) dosyasını bir repoya ekleyin.
2. `servers` listesine agent adlarını yazın. Adlar **Project settings → Agent pools → Agents** altındakiyle aynı olmalıdır.
3. `pool` ve `logPaths` değerlerini kendinize göre değiştirin.
4. Bu dosyadan bir pipeline oluşturup bir kez elle çalıştırın.

Zamanlama 4 saatte birdir ve saatler UTC'dir. Varsayılan dalınız `main` değilse `branches` altını değiştirin.

## 3. Ekranı açın

Projede **Pipelines → Storage Monitor** sayfasını açın ve izleme pipeline'ını seçin. Seçim proje için kaydedilir ve herkes için geçerlidir.

## 4. Bildirimi açın

Boş alan %10'un altına inince o sunucunun job'ı başarısız olur ve Azure DevOps'un standart "build failed" bildirimi devreye girer. Aynı disk için 24 saatte bir yinelenir, aradaki çalışmalar "succeeded with issues" biter.

Zamanlanmış çalışmalarda e-postanın ekibe gitmesi için:

1. **Project settings → Notifications → New subscription** ile **Build → A build fails** seçin.
2. Alıcı ekibi belirleyin ve filtreye izleme pipeline'ını ekleyin.
3. Azure DevOps Server kullanıyorsanız sunucuda SMTP ayarlı olmalıdır.

Agent tamamen kapalıysa görev çalışmaz ve e-posta gitmez.

## Sunucuda tutulan dosya

Görev, 90 günlük disk geçmişini agent'ın kurulu olduğu klasörde `_storagemonitor/state.json` dosyasında tutar. Sunucuya kalıcı olarak yazdığı tek dosya budur. Agent hesabı bu klasöre yazamıyorsa ölçüm yine gelir, ancak geçmiş tutulmaz ve kritik disk her çalışmada bildirim üretir.

## Sorun giderme

| Belirti | Çözüm |
|---|---|
| `No measurements were found` | Doğru pipeline'ı seçtiğinizi ve en az bir job'ın bittiğini kontrol edin. |
| `HTTP 401` veya `HTTP 403` | Hesabınızın projede build görüntüleme izni olmalıdır. |
| Job başlamıyor | Agent kapalı olabilir veya adı `servers` listesindekiyle eşleşmiyordur. |
| Logda `History could not be saved` yazıyor | Agent hesabına agent klasöründe yazma izni verin. |
| Disk `Unknown` görünüyor | Disk okunamadı. Ayrıntı o çalışmanın logundadır. |
