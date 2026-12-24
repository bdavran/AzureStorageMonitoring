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

## Sorun giderme

| Belirti | Çözüm |
|---|---|
| `No measurements were found` | Doğru pipeline'ı seçtiğinizi ve en az bir job'ın bittiğini kontrol edin. |
| `HTTP 401` veya `HTTP 403` | Hesabınızın projede build görüntüleme izni olmalıdır. |
| Job başlamıyor | Agent kapalı olabilir veya adı `servers` listesindekiyle eşleşmiyordur. |
| Disk `Unknown` görünüyor | Disk okunamadı. Ayrıntı o çalışmanın logundadır. |
