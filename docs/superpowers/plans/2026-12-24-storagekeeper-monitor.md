# StorageKeeper Monitor Implementation Plan

> **Geçersiz (2026-12-24).** Yerine [2026-12-24-remote-collector.md](2026-12-24-remote-collector.md) geçti.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Self-hosted agent sunucularının disk ve klasör doluluğunu gösteren, hiçbir şey silemeyen bir Azure DevOps eklentisi.

**Architecture:** `StorageKeeperMonitor@1` görevi sunucuda ölçüm yapar, geçmişi agent ana klasöründe tutar ve snapshot JSON'unu build eki olarak yükler. Hub, izleme pipeline'ının son çalışmalarındaki ekleri okur ve gösterir. İki paket kod paylaşmaz, ortak sözleşme `fixtures/snapshot.v1.json` dosyasıdır.

**Tech Stack:** TypeScript 5, Node 20/16 (`azure-pipelines-task-lib` 4), React 18, Vite 6, `@fluentui/react` 8, `azure-devops-extension-sdk` 4, Vitest 2, `tfx-cli`.

**Spec:** `docs/superpowers/specs/2026-12-23-storagekeeper-monitor-design.md`

**Kaynak repo:** `/home/user/azuredevopsstoragekeeper` (yoksa `bdavran/AzureDevopsStoragekeeper` klonlanır). Aşağıda `SRC/` ile gösterilir, salt okunurdur.

## Global Constraints

- Publisher `storagekeeper`, eklenti `storagekeeper-monitor`, görev `StorageKeeperMonitor`, Major sürüm 1, yeni GUID.
- Yetkiler tam olarak `vso.build` ve `vso.agentpools`.
- Çalıştırıcılar `Node20_1` ve `Node16`, `minimumAgentVersion` `2.206.1`. Node 16'da bulunmayan API kullanılmaz.
- Görev `visibility: ["Build"]`, `runsOn: ["Agent"]`. Ekler Build API'sinden okunduğu için Release desteklenmez.
- REST sürümü `6.0`, build ekleri için `6.0-preview.2` (Azure DevOps Server 2020 uyumu).
- Üretim kodunda dosya silme çağrısı ve `POST`, `PUT`, `PATCH`, `DELETE` isteği bulunmaz.
- Ölçülemeyen değer `null` olur, asla `0` veya `%100` boş sayılmaz.
- Ekran metinleri İngilizce, belgeler Türkçe. Tasarım değerleri `SRC/DESIGN.md`, etkileşim kuralları `SRC/AGENTS.md`.
- Commit mesajlarında oturumun attribution satırları kullanılır.

## Review Focus

1. Erişilemeyen UNC yolu: dosya çağrısı hiç dönmese de görev süre sınırında biter ve disk sonucunu gönderir (Task 3).
2. Kritik diskin bir çalışmada okunamaması: bildirim sayacı sıfırlanmaz, sonraki çalışmada fazladan e-posta gitmez (Task 4).
3. Zamanlamanın birkaç dakika erken başlaması: 24 saatlik tekrar bildirimi 28. saate kaymaz (Task 4).
4. Diskin büyütülmesi: eski kapasitedeki noktalar dolma tahminini bozmaz (Task 5).
5. Kapalı bir agent yüzünden bitmeyen çalışma: diğer sunucuların verisi yine görünür (Task 2).

## Dosya Yapısı

```
package.json, vss-extension.json, overview.md, README.md, INSTALL.md, .gitignore
azure-pipelines.sample.yml          örnek izleme pipeline'ı
fixtures/snapshot.v1.json           görev ile hub arasındaki sözleşme
scripts/package-vsix.mjs            paketleme
scripts/verify-readonly.mjs         salt okunurluk denetimi (+ .test.mjs)
static/images/logo.png
tasks/StorageKeeperMonitorTask/src/
  types.ts     snapshot tipleri      inputs.ts    girdi okuma, doğrulama
  disks.ts     disk ölçümü           folders.ts   klasör tarama
  history.ts   durum dosyası         alerts.ts    bildirim kararı
  run.ts       akış (test edilir)    index.ts     tl bağlantısı
hub/src/
  types.ts                           snapshot tipleri ve parseSnapshot
  services/  adoSdk.ts, adoClient.ts, collect.ts, settings.ts
  domain/    status.ts, forecast.ts, rows.ts, format.ts
  components/ Header, ServersView, FoldersView, ArtifactsView, SetupView,
              Sparkline, HistoryChart, Icons (.tsx)
  dev/fixtures.ts                    yalnızca yerel geliştirme
  App.tsx, main.tsx, theme.ts, styles.css
```

---

### Task 1: Proje iskeleti, disk ölçümü ve build eki

**Files:**
- Create: `package.json`, `.gitignore`, `vss-extension.json`, `scripts/verify-readonly.mjs`, `fixtures/snapshot.v1.json`, `static/images/logo.png`
- Create: `tasks/StorageKeeperMonitorTask/{package.json,tsconfig.json,task.json,icon.png}` ve `src/{types,inputs,disks,run,index}.ts`
- Test: `scripts/verify-readonly.test.mjs`, `src/{disks,inputs,run}.test.ts`

**Interfaces — Produces:**

```ts
// types.ts (hub/src/types.ts aynı tipleri tanımlar)
type DiskStatus = 'healthy' | 'warning' | 'critical' | 'unknown';
interface HistoryPoint { date: string /* UTC YYYY-MM-DD */; totalBytes: number; freeBytes: number }
interface DiskReading { path: string; totalBytes: number | null; freeBytes: number | null; freePercent: number | null }
interface DiskSnapshot extends DiskReading { status: DiskStatus; history: HistoryPoint[] }
interface SizedPath { path: string; sizeBytes: number }
interface FolderSnapshot {
  kind: 'log' | 'work' | 'dump'; path: string;
  sizeBytes: number | null; fileCount: number | null;   // null: taranamadı
  oldestFileAt: string | null; newestFileAt: string | null;
  topSubfolders: SizedPath[]; topFiles: SizedPath[];
  unreadableCount: number; incomplete: boolean; missing: boolean;
}
interface Thresholds { warningFreePercent: number; criticalFreePercent: number }
interface Snapshot {
  schemaVersion: 1; server: string; agent: string; pool: string; os: string;
  measuredAt: string; historyAvailable: boolean;
  thresholds: Thresholds; disks: DiskSnapshot[]; folders: FolderSnapshot[];
}
// disks.ts
function parseWindowsDisks(json: string): DiskReading[]
function parseDf(stdout: string): DiskReading[]
function measureDisks(): Promise<DiskReading[]>
function diskStatus(d: DiskReading, t: Thresholds): DiskStatus
// inputs.ts
interface MonitorInputs extends Thresholds { logPaths: string[]; includeWorkFolder: boolean; includeDumps: boolean;
  dumpPaths: string[]; failOnCritical: boolean; realertHours: number; scanTimeoutMinutes: number }
function parseInputs(get: (name: string) => string | undefined): MonitorInputs   // geçersizse Error
// run.ts
type Outcome = 'succeeded' | 'issues' | 'failed';
interface RunDeps { inputs: MonitorInputs; identity: Pick<Snapshot, 'server'|'agent'|'pool'|'os'>; workFolder: string;
  homeDirectory: string; tempDirectory: string; now: Date; measureDisks: () => Promise<DiskReading[]>;
  addAttachment: (type: string, name: string, path: string) => void; log: { info(m: string): void; warning(m: string): void } }
function runMonitor(deps: RunDeps): Promise<{ outcome: Outcome; message: string; snapshot: Snapshot }>
const ATTACHMENT_TYPE = 'storagekeeper.monitor.snapshot';
```

- [ ] **Step 1: İskelet.** `SRC`'den `tsconfig.json`, `icon.png`, `logo.png`, `.gitignore` ve paket sürümlerini al. Kök betikler: `install:all`, `dev`, `build`, `test`, `typecheck`, `package:vsix`. `npm test`, `node --test scripts/` komutunu da çalıştırır. `task.json` girdileri ve varsayılanları spec bölüm 5'teki tablonun aynısıdır.
- [ ] **Step 2: Salt okunurluk testini yaz.** `findViolations(files: {path, text}[]): string[]` ve `checkScopes(manifest): string[]`:

```js
assert.equal(findViolations([{ path: 'a.ts', text: "fs.rmSync(p)" }]).length, 1);
assert.equal(findViolations([{ path: 'a.ts', text: "await fs.promises.unlink(p)" }]).length, 1);
assert.equal(findViolations([{ path: 'a.ts', text: "fetch(u, { method: 'DELETE' })" }]).length, 1);
assert.equal(findViolations([{ path: 'a.ts', text: "fs.renameSync(a, b)" }]).length, 0);
assert.deepEqual(checkScopes({ scopes: ['vso.build', 'vso.agentpools'] }), []);
assert.equal(checkScopes({ scopes: ['vso.build_execute', 'vso.agentpools'] }).length, 2); // fazla + eksik
```

  Aynı test dosyası gerçek `tasks/*/src` ve `hub/src` ağacını (testler hariç) ve gerçek manifesti de denetler. Yasaklılar: `rm`, `rmdir`, `unlink`, `truncate` ve `Sync` halleri, `Remove-Item`, tırnak içinde `POST|PUT|PATCH|DELETE`.
- [ ] **Step 3: Disk testlerini yaz.**

```ts
expect(parseWindowsDisks('{"DeviceID":"C:","Size":1000,"FreeSpace":100}'))            // tek disk: dizi değil
  .toEqual([{ path: 'C:', totalBytes: 1000, freeBytes: 100, freePercent: 10 }]);
expect(parseWindowsDisks('[{"DeviceID":"D:","Size":null,"FreeSpace":null}]')[0])
  .toEqual({ path: 'D:', totalBytes: null, freeBytes: null, freePercent: null });
// df -PT -k -l çıktısı: tmpfs, devtmpfs, overlay, squashfs, efivarfs, iso9660 atlanır
expect(parseDf(dfFixture).map(d => d.path)).toEqual(['/', '/data disk']);              // boşluklu bağlama noktası
expect(parseDf(dfSameDeviceTwice)).toHaveLength(1);                                     // en kısa yol kalır
expect(parseDf(dfOnlyOverlayRoot).map(d => d.path)).toEqual(['/']);                     // container agent
const t = { warningFreePercent: 15, criticalFreePercent: 10 };
expect([9.9, 10, 14.9, 15, null].map(p => diskStatus(reading(p), t)))
  .toEqual(['critical', 'warning', 'warning', 'healthy', 'unknown']);
```

- [ ] **Step 4: Girdi ve akış testlerini yaz.**

```ts
expect(() => parseInputs(get({ warningFreePercent: '10', criticalFreePercent: '15' }))).toThrow(/criticalFreePercent/);
expect(() => parseInputs(get({ warningFreePercent: '120' }))).toThrow(/warningFreePercent/);
expect(() => parseInputs(get({ realertHours: 'abc' }))).toThrow(/realertHours/);
expect(parseInputs(get({ logPaths: 'C:\\Logs\n\nD:\\App, Logs' })).logPaths).toEqual(['C:\\Logs', 'D:\\App, Logs']); // yalnızca satır böler

expect((await runMonitor(deps({ disks: [ok, unreadable] }))).outcome).toBe('issues');
expect((await runMonitor(deps({ disks: [unreadable] }))).outcome).toBe('failed');
expect(attached).toEqual([['storagekeeper.monitor.snapshot', 'PROD-WEB-01.json', expect.any(String)]]);
```

- [ ] **Step 5: Testleri çalıştır.** `npm test` → modüller olmadığı için FAIL.
- [ ] **Step 6: Uygula.** Windows komutu: `Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress`. Linux komutu: `LC_ALL=C df -PT -k -l`; `df` hata koduyla çıkıp çıktı verdiyse çıktı kullanılır. İki komutta süre sınırı 30 saniye. Diğer platformlar açık hata verir. Boş yüzde = kullanılabilir / toplam, iki ondalık. Ek adındaki sunucu adında `[A-Za-z0-9._-]` dışındaki karakterler `-` olur. `index.ts`, `tl.addAttachment` kullanır, sonucu `tl.setResult` ile verir ve `process.exit(0)` ile çıkar. Bu task'ta `folders: []`, `history: []`, `historyAvailable: false`.
- [ ] **Step 7: Sözleşme testi.** `fixtures/snapshot.v1.json` içine iki disk ve üç tür klasör içeren tam bir örnek yaz. `run.test.ts`, üretilen snapshot'ın üst düzey ve disk anahtarlarının örnekle aynı olduğunu doğrular.
- [ ] **Step 8: Doğrula.** `npm run build && npm test` → PASS. Derlenen görevi bu Linux ortamında `INPUT_*` ve `AGENT_*` değişkenleriyle çalıştır: çıktıda `##vso[task.addattachment` ve gerçek disk değerleri görünür.
- [ ] **Step 9: Commit** — `feat: measure disks and publish snapshot attachment`

---

### Task 2: En küçük hub ve ilk VSIX

**Files:**
- Create: `hub/{package.json,tsconfig.json,vite.config.ts,index.html}`, `hub/src/{types.ts,App.tsx,main.tsx,theme.ts,styles.css}`, `hub/src/services/{adoSdk,adoClient,collect,settings}.ts`, `scripts/package-vsix.mjs`, `overview.md`, `azure-pipelines.sample.yml`, `INSTALL.md`
- Test: `hub/src/types.test.ts`, `hub/src/services/{adoClient,collect}.test.ts`

**Interfaces**
- Consumes: Task 1 `Snapshot` tipleri ve `fixtures/snapshot.v1.json`.
- Produces:

```ts
function parseSnapshot(raw: unknown): Snapshot | null            // schemaVersion !== 1 veya bozuk → null
interface AdoContext { inAzureDevOps: boolean; collectionUrl: string; projectId: string; projectName: string; getToken(): Promise<string> }
function initAdo(): Promise<AdoContext>
interface MonitorRun { id: number; number: string; status: string; queuedAt: string; webUrl: string }
interface AttachmentRef { name: string; timelineId: string; recordId: string }
class AdoClient { constructor(ctx: AdoContext);
  listDefinitions(): Promise<{ id: number; name: string }[]>;
  listRuns(definitionId: number, top: number): Promise<MonitorRun[]>;
  listSnapshots(runId: number): Promise<AttachmentRef[]>;
  getSnapshot(runId: number, ref: AttachmentRef): Promise<unknown> }
interface Settings { definitionId: number | null; staleHours: number; knownServers: { name: string; lastSeenAt: string }[] }
function loadSettings(ctx: AdoContext): Promise<Settings>        // varsayılan staleHours 10
function saveSettings(ctx: AdoContext, s: Settings): Promise<void>
interface Collected { snapshots: { snapshot: Snapshot; run: MonitorRun }[]; warnings: string[] }
function collectSnapshots(client: AdoClient, definitionId: number, known: string[]): Promise<Collected>
```

- [ ] **Step 1: İstemci testlerini yaz.** `fetch` taklit edilir:

```ts
expect(urls[0]).toContain('/_apis/build/builds?definitions=7&$top=50&statusFilter=all&queryOrder=queueTimeDescending');
expect(urls[1]).toContain('/_apis/build/builds/42/attachments/storagekeeper.monitor.snapshot?api-version=6.0-preview.2');
// timelineId ve recordId, _links.self.href içinden okunur; istek collectionUrl üzerinden yeniden kurulur,
// böylece token yanıttaki yabancı bir adrese gönderilmez
expect(new URL(urls[2]).origin).toBe('https://dev.azure.com');
await expect(client401.listRuns(7, 50)).rejects.toThrow('401');
```

- [ ] **Step 2: Toplama testlerini yaz.**

```ts
it('bitmemiş çalışmadaki snapshotları da kullanır')                    // run.status 'inProgress'
it('aynı sunucu için measuredAt değeri en yeni olanı seçer')
it('bilinen sunucular ilk 5 çalışmada bulununca durur')                 // listSnapshots 5 kez çağrılır
it('bilinmeyen sunucu varken 50 çalışmanın hepsine bakar')
it('okunamayan tek ek uyarı üretir, diğerlerini düşürmez')
it('schemaVersion 2 olan ek için "newer version" uyarısı verir')
it('fixtures/snapshot.v1.json dosyasını kayıpsız okur')                 // parseSnapshot(fixture) toEqual fixture
```

- [ ] **Step 3: Çalıştır.** `npm --prefix hub test` → FAIL.
- [ ] **Step 4: Uygula.** `adoSdk.ts`, `SRC/hub/src/services/adoSdkService.ts` içindeki `initializeAdoSdk` ve `getFreshSdkAccessToken` mantığını alır, saklama politikası kısmını almaz. Çalışmalar yeniden eskiye beşerli gruplarla taranır. Ayar anahtarı `monitor.settings.<projectId>`, kapsam `Default`. Ekran: pipeline seçimi, `Refresh`, hata ve uyarı alanı, sunucu, disk, boş yüzde ve ölçüm zamanını gösteren düz tablo.
- [ ] **Step 5: Paketleme.** `SRC/scripts/package-vsix.mjs` uyarlanır. Tek hub katkısı `ms.vss-build-web.build-hub-group`, adı `Storage Monitor`. Betik geçici klasörü temizlediği için salt okunurluk denetiminin kapsamı dışındadır, pakete girmez.
- [ ] **Step 6: Örnek pipeline.** `servers` (object) ve `pool` parametreleri, `cron: '0 */4 * * *'` (UTC), `always: true`, `trigger: none`. Sunucu başına job adı `monitor_${{ replace(replace(server, '-', '_'), '.', '_') }}`, `demands: Agent.Name -equals ${{ server }}`, `timeoutInMinutes: 20`, `checkout: none`.
- [ ] **Step 7: Doğrula.** `npm run typecheck && npm test && npm run package:vsix` → PASS, `dist/storagekeeper.storagekeeper-monitor-0.1.0.vsix` oluşur. `unzip -l` ile pakette test, `dev/` veya örnek veri olmadığını doğrula.
- [ ] **Step 8: Commit ve push** — `feat: minimal hub and first installable package`

> **DUR — proje sahibinin denemesi.** VSIX ve kısa `INSTALL.md` verilir. Kontrol edilecekler: (1) hub ekleri okuyor mu, (2) bitmemiş çalışmanın eki okunuyor mu, (3) agent, ana klasörüne yazabiliyor mu, (4) pipeline seçimi sayfa yenilenince kalıyor mu. Task 3 ve 4 sonucu beklemeden yapılabilir. Task 5 ve sonrası (1) olumlu olmadan başlamaz.

---

### Task 3: Klasör taraması

**Files:**
- Create: `tasks/StorageKeeperMonitorTask/src/folders.ts` · Modify: `src/run.ts` · Test: `src/folders.test.ts`, `src/run.test.ts`

**Interfaces — Produces:**

```ts
interface FolderScanOptions { logPaths: string[]; workFolder: string | null; includeDumps: boolean; dumpPaths: string[];
  deadlineMs: number; now?: () => number; opendir?: typeof fs.promises.opendir }
function scanFolders(o: FolderScanOptions): Promise<FolderSnapshot[]>
function expandPath(raw: string, env: NodeJS.ProcessEnv): string
```

- [ ] **Step 1: Testleri yaz.** Geçici klasörde gerçek dosyalarla:

```ts
expect(log).toMatchObject({ kind: 'log', sizeBytes: 600, fileCount: 3, missing: false, incomplete: false, unreadableCount: 0 });
expect(log.topFiles[0]).toEqual({ path: join('app', 'big.log'), sizeBytes: 300 });      // köke göreli yol
expect(log.topSubfolders).toHaveLength(10);                                             // 12 alt klasörden
expect(absent).toMatchObject({ missing: true, incomplete: false, sizeBytes: null });
expect(withDeniedChild).toMatchObject({ unreadableCount: 1, incomplete: true });        // opendir EACCES verir
expect(deniedRoot).toMatchObject({ missing: false, incomplete: true, sizeBytes: null });
it('sembolik bağlantıyı izlemez')
it('asılı kalan opendir çağrısında süre sınırında döner', …)                            // hiç çözülmeyen promise
it('süre dolunca taranmayan klasörü sizeBytes null, incomplete true döndürür')
it('_work içindeki dumpPaths klasörünü ikinci kez saymaz')
expect(expandPath('%APPDATA%\\x;$(Agent.WorkFolder)', { APPDATA: 'A', AGENT_WORKFOLDER: 'W' })).toBe('A\\x;W');
```

- [ ] **Step 2: Çalıştır** → FAIL.
- [ ] **Step 3: Uygula.** Sıra: log klasörleri, `_work`, ek dump klasörleri. `_work` bir kez gezilir, `work` ve `dump` sonuçları aynı gezintiden çıkar. Dump uzantıları: `.trx .dmp .hdmp .mdmp .coverage .diag`. `_work` için alt klasör sınırı 200, diğerlerinde 10. Her dosya sistemi beklemesi süre sınırıyla `Promise.race` içinde yarışır. Yalnızca `ENOENT` `missing` sayılır.
- [ ] **Step 4: `run.ts`'e bağla.** Önce diskler ölçülür. Tarama hatası veya eksikliği uyarı yazar ama job sonucunu değiştirmez. Test: `scanFolders` hata verse de disk içeren snapshot eklenir.
- [ ] **Step 5: Doğrula.** `npm test` → PASS. Derlenen görevi büyük bir gerçek klasörde çalıştır ve toplamı `du -sb --apparent-size` ile karşılaştır.
- [ ] **Step 6: Commit** — `feat: scan log, work and dump folders`

---

### Task 4: Geçmiş ve bildirim

**Files:**
- Create: `src/history.ts`, `src/alerts.ts` · Modify: `src/run.ts` · Test: `src/{history,alerts,run}.test.ts`

**Interfaces — Produces:**

```ts
interface MonitorState { version: 1; disks: Record<string, HistoryPoint[]>; alerts: Record<string, string /* ISO */> }
function loadState(file: string): { state: MonitorState; warning?: string }
function saveState(file: string, state: MonitorState): void                             // yazılamazsa Error
function addHistory(state: MonitorState, disks: DiskReading[], now: Date): MonitorState
function decideAlerts(disks: DiskSnapshot[], alerts: Record<string, string>, now: Date, realertHours: number)
  : { notify: string[]; alerts: Record<string, string> }
```

- [ ] **Step 1: Geçmiş testlerini yaz.**

```ts
it('aynı UTC gününde noktayı günceller, ertesi gün yenisini ekler')
it('90 günden eski noktaları düşürür')
it('okunamayan disk için nokta eklemez, eski noktaları korur')
it('dosya yoksa uyarısız boş durum döndürür')
it('bozuk JSON dosyasını state.json.corrupt adına taşır ve uyarı döndürür')
it('önce state.json.tmp yazar, sonra yeniden adlandırır')
```

- [ ] **Step 2: Bildirim testlerini yaz.** `realertHours` 24:

```ts
expect(decide(critical, {}).notify).toEqual(['D:']);                                    // yeni kritik
expect(decide(critical, { 'D:': hoursAgo(4) }).notify).toEqual([]);
expect(decide(critical, { 'D:': hoursAgo(23.6) }).notify).toEqual(['D:']);              // 30 dk tolerans
expect(decide(healthy, { 'D:': hoursAgo(4) }).alerts).toEqual({});
expect(decide(unknown, { 'D:': hoursAgo(4) }).alerts).toEqual({ 'D:': hoursAgo(4) });   // sayaç korunur
```

- [ ] **Step 3: Akış testlerini yaz.**

```ts
it('yeni kritik diskte failed, bekleme süresinde issues döner')
it('failOnCritical false iken kritik disk issues döner')
it('uyarı eşiğinde issues döner')
it('eki sonuç kararından önce yükler')
it('durum dosyası yazılamazsa historyAvailable false olur ve kritik her çalışmada failed döner')
```

- [ ] **Step 4: Çalıştır** → FAIL.
- [ ] **Step 5: Uygula.** Dosya: `<homeDirectory>/_storagemonitor/state.json`. Kaydetme, snapshot oluşturulmadan önce denenir ki `historyAvailable` doğru olsun. Hata iletisi disk yolunu, boş yüzdeyi ve boş alanı içerir, örneğin `Critical: D: 6.2% free (31.00 GB)`.
- [ ] **Step 6: Doğrula.** `npm test` → PASS. Derlenen görevi arka arkaya iki kez kritik eşik zorlanarak çalıştır: ilki `result=Failed`, ikincisi `result=SucceededWithIssues`.
- [ ] **Step 7: Commit** — `feat: keep disk history and throttle critical alerts`

---

### Task 5: Hub hesapları

**Files:**
- Create: `hub/src/domain/{status,forecast,rows,format}.ts` · Modify: `hub/src/services/adoClient.ts` · Test: `hub/src/domain/*.test.ts`

**Interfaces — Produces:**

```ts
type ServerStatus = 'critical' | 'stale' | 'unknown' | 'warning' | 'healthy';           // sıralama da budur
interface AgentInfo { name: string; pool: string; online: boolean }
interface ServerRow { server: string; status: ServerStatus; snapshot: Snapshot | null; run: MonitorRun | null;
  lastSeenAt: string; agentOnline: boolean | null }
function buildRows(c: Collected, known: Settings['knownServers'], agents: AgentInfo[], staleHours: number, now: Date): ServerRow[]
function mergeKnown(known: Settings['knownServers'], c: Collected): Settings['knownServers']
function daysUntilFull(history: HistoryPoint[], currentFree: number | null): number | null
function formatBytes(n: number | null): string       // null → '—', sayı ile birim arasında \u00A0
function formatAge(iso: string, now: Date): string
AdoClient.listAgents(): Promise<AgentInfo[]>          // yalnızca self-hosted havuzlar
```

- [ ] **Step 1: Testleri yaz.**

```ts
expect(rows.map(r => r.status)).toEqual(['critical', 'stale', 'unknown', 'warning', 'healthy']);
it('11 saatlik kritik ölçümü stale gösterir')                                           // staleHours 10
it('snapshotı bulunamayan bilinen sunucuyu stale ve snapshot null döndürür')
it('gelecekteki measuredAt değerini 0 yaşında sayar')
it('agent listesi alınamazsa agentOnline null olur')
expect(daysUntilFull(losing(10 * GB, 5 /* gün */), 40 * GB)).toBe(4);
expect(daysUntilFull(losing(10 * GB, 4), 40 * GB)).toBeNull();                          // en az 5 nokta
expect(daysUntilFull(growingFree, 40 * GB)).toBeNull();
expect(daysUntilFull(verySlow, 400 * GB)).toBeNull();                                   // > 365 gün
it('kapasite değiştiyse yalnızca son kapasitedeki noktaları kullanır')
```

- [ ] **Step 2: Çalıştır** → FAIL.
- [ ] **Step 3: Uygula.** Eğilim: son noktadan geriye 14 gün, gün numarasına göre `freeBytes` en küçük kareler. Sonuç aşağı yuvarlanır, en az 0.
- [ ] **Step 4: Doğrula ve commit** — `npm test` → PASS. `feat: derive server status and fill forecast`

---

### Task 6: Servers ekranı

**Files:**
- Create: `hub/src/components/{Header,ServersView,Sparkline,HistoryChart,Icons}.tsx`, `hub/src/dev/fixtures.ts` · Modify: `App.tsx`, `styles.css` · Test: `hub/src/App.test.tsx` (`@testing-library/react`, `jsdom`)

**Interfaces**
- Consumes: Task 5 `buildRows`, `daysUntilFull`, `formatBytes`, `formatAge`.
- Produces: `ServersView({ rows, now, onForget(server) })`, `Sparkline({ points })`, `HistoryChart({ points, thresholds })`.

- [ ] **Step 1: `dataviz` ve `frontend-design` skill'lerini oku.** Grafik ve tablo kararları bunlara ve `SRC/DESIGN.md` değerlerine uyar.
- [ ] **Step 2: Testleri yaz.**

```ts
expect(screen.getByRole('row', { name: /PROD-WEB-01.*Critical.*6\.2%/ })).toBeVisible();
expect(screen.getByRole('row', { name: /BUILD-02.*No recent data.*agent offline/i })).toBeVisible();
it('unknown disk için yüzde yerine "Not measured" yazar')
it('historyAvailable false ise "History unavailable" yazar')
it('satır klavyeyle açılır ve aria-expanded güncellenir')
it('sekme ve açık sunucu URL parametrelerinden geri yüklenir')                          // ?tab= &server=
it('yenileme hata verirse eski satırlar kalır ve hata görünür')
it('pipeline seçilmemişse Setup sekmesine yönlendirir')
```

- [ ] **Step 3: Çalıştır** → FAIL.
- [ ] **Step 4: Uygula.** Yerleşim spec bölüm 8'deki taslaktır. Üst özet sırası Critical, Warning, No recent data, Unknown, Healthy. `Remove from list` yalnızca stale sunucuda görünür ve onay ister. Örnek veri yalnızca `import.meta.env.DEV` içindeki dinamik import ile yüklenir, sunucu adları `DEMO-` ile başlar.
- [ ] **Step 5: Tarayıcıda bak.** `npm run dev` ile 1440 ve 768 piksel genişlikte ekran görüntüsü al. Taşma, kontrast ve odak halkasını kontrol et, bulunanları düzelt.
- [ ] **Step 6: Commit** — `feat: servers view with history and forecast`

---

### Task 7: Folders, Artifacts ve Setup ekranları

**Files:**
- Create: `hub/src/components/{FoldersView,ArtifactsView,SetupView}.tsx` · Modify: `adoClient.ts`, `App.tsx` · Test: `hub/src/components/*.test.tsx`, `adoClient.test.ts`

**Interfaces — Produces:**

```ts
interface PipelineArtifacts { definitionId: number; pipeline: string; buildCount: number; sizeBytes: number; unknownSizeCount: number }
AdoClient.listArtifactUsage(): Promise<{ pipelines: PipelineArtifacts[]; warnings: string[] }>
function buildYaml(o: { pool: string; servers: string[]; logPaths: string[]; warningFreePercent: number; criticalFreePercent: number }): string
```

- [ ] **Step 1: Testleri yaz.**

```ts
it('eksik klasörü "at least 1.20 GB", taranamayanı "Not scanned", olmayanı "Not on server" gösterir')
it('klasörleri boyuta göre sıralar, null boyut sona gider')
it('_work ile dump toplamını birleştirmez, "included in _work" notu gösterir')
expect(usage.pipelines[0]).toEqual({ definitionId: 5, pipeline: 'CI', buildCount: 2, sizeBytes: 300, unknownSizeCount: 1 });
it('artifact verisini yalnızca sekme açılınca ister')
it('ayar kaydı başarısız olursa hata gösterir ve formu korur')
expect(yaml.load(buildYaml(opts))).toMatchObject({ trigger: 'none' });                  // js-yaml, devDependency
it('tek tırnak içeren yolu geçerli YAML olarak yazar')
```

- [ ] **Step 2: Çalıştır** → FAIL.
- [ ] **Step 3: Uygula.** Artifacts: son 80 tamamlanmış build, eşzamanlılık 6, başlıkta `Last 80 builds`. `buildYaml` çıktısı `azure-pipelines.sample.yml` ile aynı yapıdadır, bir test ikisini varsayılan değerlerle karşılaştırır. Kopyalama sonucu `aria-live="polite"` ile duyurulur.
- [ ] **Step 4: Tarayıcıda üç ekranı kontrol et**, ardından `npm test` → PASS.
- [ ] **Step 5: Commit** — `feat: folders, artifacts and setup views`

---

### Task 8: Belgeler ve sürüm paketi

**Files:**
- Create: `README.md` · Modify: `INSTALL.md`, `overview.md`, `vss-extension.json`, `task.json` (sürüm `1.0.0`)

- [ ] **Step 1: `INSTALL.md`.** Paketi kurma (Server ve Services), pipeline oluşturma, izinler, `NODE_EXTRA_CA_CERTS`, bildirim aboneliği ve SMTP, geçmiş dosyasının yeri, güncelleme, sorun giderme.
- [ ] **Step 2: `README.md`.** Ne yaptığı, ne yapmadığı, geliştirme komutları. Bilinen sınırlar: agent kapalıysa e-posta gitmez, eklerdeki dosya yollarını build görebilen herkes okur, harfsiz bağlanmış Windows birimleri ölçülmez.
- [ ] **Step 3: Son doğrulama.** `npm run typecheck && npm test && npm run package:vsix` → PASS. Pakette `DEMO-` metni ve test dosyası bulunmaz.
- [ ] **Step 4: Commit ve push** — `docs: add install guide and release 1.0.0`
- [ ] **Step 5: Kabul.** Proje sahibi 1.0.0 paketini kurar ve en az bir sunucunun ölçümünü ekranda görür. Bu yapılmadan iş "tamamlandı" sayılmaz.
