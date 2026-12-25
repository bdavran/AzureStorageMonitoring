# Remote Collector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bütün Windows agent sunucularının disklerini pipeline çalıştırmadan, tek sunucudan okuyup Azure DevOps ekranında ve e-postada göstermek.

**Architecture:** Görev Zamanlayıcı'daki PowerShell betiği sunucuları agent havuzlarından bulur, disklerini CIM ile okur ve sonucu eklentinin veri deposuna yazar. Eklenti yalnızca bu depoyu okuyan ekrandır.

**Tech Stack:** Windows PowerShell 5.1, Pester 5 (yalnızca geliştirmede), React 18, TypeScript, Vite 6, Vitest 2, tfx-cli.

**Spec:** [2026-12-24-remote-collector-design.md](../specs/2026-12-24-remote-collector-design.md)

## Global Constraints

- Betik Windows PowerShell 5.1 ile çalışır, ek modül istemez. Betik dosyaları yalnızca ASCII içerir, çünkü 5.1 BOM'suz UTF-8'i yanlış okur.
- Hedef sunucuda yalnızca `Get-CimInstance` kullanılır. Azure DevOps'a tek yazma isteği, eklentinin kendi veri adresine giden `PUT` isteğidir.
- Ölçülemeyen değer `null` kalır, asla 0 veya %100 olmaz.
- Ayar dosyasında parola veya PAT bulunmaz. Bütün bağlantılar betiği çalıştıran Windows hesabıyla yapılır.
- Manifest yetkisi yalnızca `vso.extension.data`. Pipeline görevi yoktur.
- Varsayılanlar: uyarı 15, kritik 10, süre sınırı 15 sn, eski veri 3 saat, yineleme 24 saat, günlük rapor 08:00, geçmiş 90 gün.
- REST sürümü `6.0`, eklenti verisi `6.0-preview.1`.
- Ekran ve betik mesajları İngilizce, belgeler Türkçe.
- **2. görevden sonra dur.** Proje sahibinin denemesi geçmeden 3. göreve başlanmaz.

## Review Focus

1. Aynı makinede birden çok agent ve farklı havuzlar: sunucu bir kez ölçülür, bütün havuzları yazılır (Görev 1).
2. Tek öğeli listeler: PowerShell tek öğeli diziyi açar, JSON'da yine dizi kalmalıdır (Görev 1).
3. Yanıt vermeyen sunucu bütün çalışmayı kilitlememeli (Görev 1).
4. İlk çalışmadan önce açılan ekran: veri koleksiyonu yoktur, depo 404 döner. Ekran kurulum mesajı gösterir, hata göstermez (Görev 2).
5. İki çalışmanın çakışması: `state.json` bozulmamalı, ikinci çalışma açık mesajla durmalı (Görev 3).

## Data contract

`fixtures/monitor-data.v1.json` iki tarafta da test edilir. Koleksiyon adı `MonitorV1`.

```ts
interface ServerDocument {
  id: string;                 // sunucu adı, büyük harf
  name: string;
  ip: string | null;          // DNS'teki ilk IPv4 adresi
  pools: string[];
  os: string;                 // 'Windows_NT', 'Linux', '' (elle eklenen)
  supported: boolean;
  lastAttemptAt: string | null;
  measuredAt: string | null;  // son başarılı ölçüm
  error: { reason: string; detail: string } | null;
  disks: Array<{ path: string; totalBytes: number | null; freeBytes: number | null;
    freePercent: number | null; status: 'healthy' | 'warning' | 'critical' | 'unknown';
    history: Array<{ date: string; totalBytes: number; freeBytes: number }> }>;
}
interface SummaryDocument {
  id: '_summary';             // alt çizgi geçerli bir sunucu adı başlangıcı değildir
  schemaVersion: 1;
  runAt: string;
  thresholds: { warningFreePercent: number; criticalFreePercent: number };
  staleAfterHours: number;
  servers: string[];          // ServerDocument.id
  warnings: string[];
}
```

---

### Task 1: Collector that finds, measures and publishes

**Files:**
- Create: `collector/StorageMonitor.ps1` (giriş), `collector/lib/{Config,Servers,Disks,AzureDevOps,Run}.ps1`, `collector/config.sample.json`, `collector/PSScriptAnalyzerSettings.psd1`
- Create: `collector/tests/{Config,Servers,Disks,AzureDevOps,Run}.Tests.ps1`, `fixtures/monitor-data.v1.json`
- Modify: `scripts/verify-readonly.mjs`, `scripts/verify-readonly.test.mjs`, `package.json`

**Interfaces — Produces:**
- `Read-MonitorConfig -Path <string>` → bütün anahtarları dolu nesne, geçersizse `throw`
- `Merge-Servers -Agents <object[]> -Config <object>` → `{ name, pools[], os, supported }[]`. Girdi: `{ pool, agent }` çiftleri
- `Get-DiskStatus -FreePercent <nullable> -Config` → durum metni
- `ConvertTo-DiskReading -Disk <CIM nesnesi> -Config` → sözleşmedeki disk nesnesi
- `Read-ServerDisks -Servers <string[]> -TimeoutSeconds <int> [-Reader <string>]` → `@{ <ad> = @{ disks; error } }`. Sunucular runspace havuzunda paralel okunur
- `Get-PoolAgents -Config` → `{ pool, agent }[]`
- `Publish-Document -CollectionUrl <string> -Document <object>`
- `Invoke-StorageMonitor -Config [-OnStep <scriptblock>]` → `{ servers, summary, steps: { name, ok, message }[] }`
- `StorageMonitor.ps1 [-ConfigPath] [-Check]`: `-Check` adımları ve disk tablosunu yazar. Başarısız adım varsa çıkış kodu 1

- [ ] **Step 1: Testleri yaz**
  - Config: eksik `collectionUrl`, bozuk JSON, bilinmeyen anahtar, kritik ≥ uyarı, 0–100 dışı eşik ayrı mesajla `throw`; boş ayarlar varsayılanları alır; `publishTo` boşsa `[collectionUrl]`; sondaki `/` silinir
  - Servers: aynı `Agent.ComputerName` tek sunucu ve iki havuz; Linux `supported=$false`; `pools`, `excludeServers` (büyük/küçük harf duyarsız), `additionalServers` uygulanır; bilgisi olmayan agent uyarı üretir
  - Disks: 9.99 → critical, 10 → warning, 15 → healthy, `$null` → unknown; `Size=0` veya `$null` bütün değerleri `null` yapar; yanıt vermeyen sunucu süre sınırında `timeout` hatası alır, diğerleri ölçülür; `HRESULT 0x80070005` → `Access denied`, bilinmeyen kod ham metinle gelir; `excludeDisks` `SRV\E:` ve `SRV/E:` ile çalışır
  - AzureDevOps: adres kodlanır, gövde UTF-8 ve `__etag: -1`, yalnızca `UseDefaultCredentials`; oturum sayfası (HTML) hata sayılır
  - Run: havuzlar okunamazsa `additionalServers` yine ölçülür; tek sunuculu sonuç JSON'da dizidir; özet en son yazılır; bir `publishTo` hatası diğerini engellemez; çıktı alanları fixture ile aynı
  - Salt okunurluk: `Remove-Item`, `Invoke-Command`, `New-PSSession`, `Invoke-CimMethod`, `Set-CimInstance`, `Remove-CimInstance`, `Invoke-WmiMethod`, `Invoke-Expression`, `Restart-Computer`, `Stop-*` yasak; `GET` dışındaki tek istek eklentinin veri adresine gider; betikler ASCII'dir
- [ ] **Step 2:** `npm run test:collector` → FAIL (dosyalar yok)
- [ ] **Step 3:** Arayüzleri yukarıdaki imzalarla yaz
- [ ] **Step 4:** `npm run test:collector` ve `npm run test:readonly` → PASS. PSScriptAnalyzer 5.1 uyum kuralları → bulgu yok
- [ ] **Step 5:** Sahte Azure DevOps sunucusu ve sahte `Get-CimInstance` ile `StorageMonitor.ps1 -Check` çalıştır; yazılan belgeler fixture biçiminde
- [ ] **Step 6:** Commit

### Task 2: Smallest screen and trial package → GATE

**Files:**
- Create: `hub/src/services/store.ts` + test, `hub/src/domain/rows.ts` + test
- Rewrite: `hub/src/types.ts` + test, `hub/src/services/{adoSdk,backend}.ts`, `hub/src/App.tsx`, `hub/src/dev/fixtures.ts`, `INSTALL.md`, `overview.md`, `vss-extension.json` (0.2.0), `scripts/package-vsix.mjs`
- Delete: `tasks/`, `azure-pipelines.sample.yml`, `fixtures/snapshot.v1.json`, `hub/src/services/{adoClient,collect,settings}*`

**Interfaces — Produces:**
- `parseMonitorData(documents: unknown[]): MonitorData | null`. `MonitorData = { summary, servers, warnings }`, özet yoksa `null`
- `loadMonitorData(): Promise<MonitorData | null>`. Koleksiyon yoksa (404) `null`
- `serverState(server, summary, now): 'measured' | 'stale' | 'unsupported'`

- [ ] **Step 1: Testleri yaz:** özet yok → `null`; 404 → `null`, 403 → hata; `schemaVersion: 2` → "Update the extension" hatası; özette olup belgesi olmayan sunucu uyarı üretir; özette olmayan belge gösterilmez; 3 saatten eski ölçüm `stale`; fixture ayrıştırılır
- [ ] **Step 2:** `npm --prefix hub test` → FAIL
- [ ] **Step 3:** Uygula. Eski veya ulaşılamayan sunucunun diski durum rengi almaz, "No recent data" ve hata nedeni yazar
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run package` → PASS. Paketler: `.vsix` ve `storage-monitor-collector-0.2.0.zip`. İçlerinde test, örnek veri ve görev yok
- [ ] **Step 5:** Ekranı tarayıcıda kontrol et
- [ ] **Step 6:** Commit, push, paketleri proje sahibine ver ve **dur**

### Task 2b: Reads aligned with the owner's disk pipeline (2026-12-25)

- [x] Havuzlar `poolType=automation` ile okunur, yapılandırılmamış ve okunamayan havuzlar bildirilir, hiçbiri okunamazsa hata verilir
- [x] Kapalı agent ölçülür, devre dışı agent atlanır
- [x] Yalnızca `https` adresi, yinelenen havuz adı reddedilir, 401/403/404 hatasında hesap adı yazılır
- [x] IP adresi, yukarı yuvarlanan dolu yüzdesi, en dolu disk önce, `-ListPools`

### Task 2c: Fallbacks for servers without WinRM (2026-12-25)

- [x] Sıra: WinRM (5985), WMI/DCOM (135), disk pipeline'ının agent kaydındaki son sonucu
- [x] Kapalı port en çok 5 saniyede anlaşılır, süre sınırı bütün yolları kapsar
- [x] Belgede `source`: `WinRM`, `WMI`, `Pipeline` veya `null`. Pipeline sonucu kendi tarihini ve okuma hatasını korur
- [x] Eskimiş sonuç güncel görünmez, son bilinen değerler tarihiyle yazılır

### Task 2d: Linux servers (2026-12-25)

- [x] Linux sunucuda disk pipeline'ının sonucu gösterilir, bağlantı denenmez, hata sayılmaz

### Task 2e: Linux over SSH (2026-12-25)

- [x] `sshUser` ve `sshKeyFile` ayarları, `df` sorgusu, neden sınıfları, geçersiz sunucu adı reddi
- [x] Gerçek `sshd` ve kısıtlı anahtarla deneme

### Task 2f: "Measure now" and the schedule (2026-12-25)

- [x] `_request` belgesi, `handledRequest`, `-Scheduled`, `intervalMinutes`, 5 dakika ara
- [x] `Install-Task.ps1` (Task 6'daki görev kurulumunun ilk hâli)
- [x] Düğme, bekleme ve gecikme mesajları, 15 saniyede bir kendiliğinden yenileme

### Task 3: History and last known values

**Files:** Create `collector/lib/State.ps1` + test. Modify `collector/lib/Run.ps1`, `collector/StorageMonitor.ps1`.

**Interfaces — Produces:**
- `Read-MonitorState -Path` → `{ version: 1, servers: ServerDocument[], alerts: @{}, lastDailyReport }` ve isteğe bağlı uyarı
- `Save-MonitorState -Path -State`
- `Update-ServerHistory -Previous <ServerDocument|null> -Current <ServerDocument> -Now <datetime>` → `ServerDocument`

- [ ] **Step 1: Testleri yaz:** günde bir nokta, 90 gün; ulaşılamayan sunucu son diskleri ve `measuredAt` değerini korur; okunamayan disk nokta eklemez; havuz listesi alınamazsa önceki liste kullanılır; bozuk dosya `.corrupt` olur; ikinci eşzamanlı çalışma "already running" ile durur; ISO tarihler hem 5.1 hem 7'de metin kalır
- [ ] **Step 2:** FAIL → **Step 3:** uygula → **Step 4:** PASS → **Step 5:** commit

### Task 4: E-mail

**Files:** Create `collector/lib/{Alerts,Mail}.ps1` + test. Modify `Config.ps1` (`smtp`, `realertHours`, `dailyReportHour`), `Run.ps1`.

**Interfaces — Produces:**
- `Get-DueAlerts -Servers -Alerts -Config -Now` → `{ due: { key, text }[], alerts }`. Anahtar `disk:SRV\C:` veya `server:SRV`
- `Format-ReportHtml -Servers -Config -Now` → HTML, bütün metinler kodlanmış
- `Send-MonitorMail -Config -Subject -Html`

- [ ] **Step 1: Testleri yaz:** yeni kritik disk hemen, ulaşılamayan sunucu ikinci çalışmada; 24 saatte bir yineleme; düzelince unutma; okunamayınca hatırlama; gönderim hatasında `alerts` değişmez; günlük rapor günde bir kez; `<` içeren sunucu adı kodlanır; `smtp` yoksa sessizce atlanır; `-Check` deneme e-postası gönderir
- [ ] **Step 2:** FAIL → **Step 3:** uygula (`System.Net.Mail.SmtpClient`) → **Step 4:** PASS, yerel sahte SMTP ile gerçek gönderim → **Step 5:** commit

### Task 5: Main screen

**Files:** Create `hub/src/domain/{forecast,sort}.ts` + test, `hub/src/components/{Summary,ServerTable,Sparkline,HistoryChart}.tsx`. Modify `App.tsx`, `styles.css`, `dev/fixtures.ts`.

**Interfaces — Produces:**
- `forecastDaysUntilFull(history, now): number | null`
- `sortServers(servers, summary, now): ServerDocument[]`

- [ ] **Step 1: Testleri yaz:** 14 günlük doğrusal eğilim; 4 nokta, düz veya boşalan disk ve 365 günü aşan sonuç → `null`; sıra Critical, No recent data, Unknown, Warning, Healthy, Not supported
- [ ] **Step 2:** FAIL → **Step 3:** uygula (spec bölüm 9) → **Step 4:** PASS, 1440 ve 768 px ekran görüntüsü, klavye kontrolü → **Step 5:** commit

### Task 6: Installation guide and release

**Files:** Rewrite `INSTALL.md`, `README.md`. Modify sürüm numaraları (1.0.0).

- [ ] **Step 1:** Rehber: en az yetkili hesap ve GPO, gMSA, klasör izinleri, Görev Zamanlayıcı kaydı (saatte bir, çakışmada yeni çalışma başlatma), SMTP, sorun giderme tablosu
- [ ] **Step 2:** `npm test && npm run typecheck && npm run package` → PASS, paket içeriği kontrolü
- [ ] **Step 3:** Commit, bütün dal için bağımsız inceleme
