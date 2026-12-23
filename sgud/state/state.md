# 現況(state)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程見 `sgud/exp/experience.md`);藍圖見 `sgud/rule/rulebook.md`.

- 更新:2026-12-22(主控,排程第 1057 項 SB-D1:前端 `timePolling` 改以 `getOptReader` 之 `rd.int` 讀取,R05;全套 221 passing,修前紅 2;待發布).前次 2026-12-21(主控任務 bc1424:前端於 `onTrace` 之 `tick`/`request` 回調內停止者該輪不發出,R16;`opt.getToken` JSDoc 與 README 之首輪敘述更正;README 載明 `request` 事件之 `token` 為布林).
- 套件版本:`package.json` 為 1.1.87(本輪未動 version);**R16(晚於 1.1.87,僅及於在 `tick`/`request` 回調內停止者之可見行為改變、API 相容)**,版號由主控決定;R15 已在提交紀錄(`56ffa11`),其發布狀態本輪未連網覆核;事件命名(R13)待主控核可之事項不變.
- 最近一次驗證:2026-12-21(bc1424)全套 220 passing、0 failing(199 + 新增 21〔`unit-client-stop-in-trace` 18、`unit-server-stop-in-trace` 3〕),`quiet-run --lock` 下平行全套連跑 6 次皆 220、`--no-parallel` 全套 1 次 220,新測試兩檔單獨連跑 20 次 0 失敗;修前紅(新案對未修 src)12 failing(tick 回調內停止 6、request 回調內停止 6)、9 passing(釘住既有派發閘門之回歸守門);mutcheck(改動行,4 項):首輪擊殺 1、存活 1(M003 等價)、逾時 2(M001、M004 以 `--rerun … --bail --test-timeout 30000` 縮範圍重跑轉被殺),另補自訂變異 6 項:擊殺 3(移除 `return`、移除 tick 之停止判斷、移除 execPolling 之停止判斷)、存活 3 皆等價(C001/C002 成對:早退時 `execIng` 設 false 或 true 皆不可觀察;C005 結算值不可觀察);eslint(src 與兩新測試檔)0 error;JSDoc 0 ERROR;`readme-lint --only w-serv-broadcast` 通過.
- 前次驗證:2026-12-20(bc1409)全套 199 passing、0 failing(193 + 新增 6〔`unit-client-first-poll`〕),`quiet-run --lock … npm test` 連跑 2 次皆 199,`--no-parallel` 全套 1 次 199,新測試檔單獨連跑 20 次 0 失敗;修前紅(新案對未修 src)3 failing;變異 8 個(改動行):擊殺 6(M006 由補案擊殺)、等價 2(首輪延遲值 0→undefined/1);eslint 對改動檔 0 error.
- 前次驗證:2026-10-31(broadcast 第 158 項)全套 193 passing、0 failing(既有 166 + 新增 27〔`unit-diag-output`〕),`quiet-run --lock … npm test` 兩次(192、193);修前紅(測試先寫,對未修 src)23 failing;變異 13 項(M1~M13)全數被擊殺(見 R14 與報告 §5);eslint 對改動檔 0 error;真實 w-conver-hapi 驗收(兩端無 error 監聽者、token 出現在鉤子回傳值與 `getToken`):預設/`logDetail`/`funLog` 三模式輸出中 token 出現 0 次(`logDetail` 為 `denied for ***`).
- 前次驗證(2026-10-29,tm-broadcast):全套 166 passing、0 failing(145 + 新增 21〔`unit-trace-client` 12、`unit-trace-server` 9〕);改造前之 145 案原樣對現行 src 145 passing(未傳 `onTrace` 之行為不變);eslint 對改動檔 0 error;負載試驗(同一批 7 檔、94 案、各 5 次):本輪改寫之 48 案失敗次數 CPU 壓力 0→0、事件迴圈阻塞 400:1000 5→0、重度阻塞 1500:3000 10→0;**變異驗證未完成**:12 項(S-M1～S-M8、C-M1～C-M4)之腳本已備(`tmp/tm-broadcast/mut.mjs`,同證據夾 `agent-out/tm-broadcast-evidence/scripts/`),僅 S-M1 一項已得(新測試 1／68 案失敗,擊殺),其餘待下一輪取得測試鎖後一次執行(見 tm-broadcast 報告 §5);指定形式之 `quiet-run --lock … npm test` 摘要亦待補(等價之全套於獨佔鎖內兩次 166／0).
- 前次驗證:2026-10-24(broadcast-run03)`npm test` 連跑 3 次皆 145 passing.broadcast-run02 時 w-serv-webdata 之 9 檔測試(複本,未動該 repo;其以未提供鉤子之方式使用本套件)對現行碼 155 passing(run03 與 tm-broadcast 皆未重跑,該 repo 不在範圍).

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試 |
|---|---|---|---|
| 伺服端廣播、佇列、在線偵測(clientEnter/clientLeave/clientChange) | 完成 | R01、R03、R07 | `unit-server-*`、`api-broadcast-polling`、`broadcast` |
| **離線時先清該 clientId 之佇列,才發 clientLeave/clientChange**(clientLeave 發出時佇列已清空,其後同 clientId 輪詢得新空佇列) | **完成(2026-10-24,待發布)** | **R12**、R07 | `unit-server-leave-queue`(14,含真實時間約 13 秒) |
| 前端輪詢、openOnce/open/broadcast/error | 完成 | R01、R02、R05、R06 | `unit-client-*`、`api-broadcast-polling` |
| **前端建構後立即輪詢一次**(其後照 `timePolling` 週期;首輪前停止則不發出) | **完成(2026-12-20,待發布;可見行為改變,API 相容)** | **R15**、R07 | `unit-client-first-poll`(6) |
| **觀察回調內停止**(前端於 `tick`/`request` 回調內呼叫 `clearBroadcast()` 者該輪不發出:不呼叫 `getToken` 與通訊物件之 `execute`、不再通知 `request`/`result`;`stop.inflight` 為 true;`result`/`deliver` 回調內與伺服端 `enter`/`leave`/`prune` 回調內停止由派發閘門涵蓋,以測試釘住) | **完成(2026-12-21,晚於 1.1.87;僅及於在該兩回調內停止者,API 相容)** | **R16**、R13、R07 | `unit-client-stop-in-trace`(18)、`unit-server-stop-in-trace`(3) |
| 停止為終態且冪等;停止後不派發 | 完成 | R01、R07 | `unit-server-clear`、`unit-client-clear` |
| 協定邊界雙向驗證(回應形狀、clientId) | 完成 | R02 | `unit-client-response`、`unit-server-polling-input` |
| 建構先驗後配 | 完成 | R04 | `unit-*-construct` |
| 停止時中止在途之輪詢請求(opt.signal) | 完成 | R10 | `unit-client-abort*`、`api-broadcast-polling`(api client stop) |
| error 事件 `{ msg, err }` 與監聽器拋錯隔離 | 完成 | R01 | `unit-listener-error` |
| **輪詢之身分驗證鉤子**:伺服端 `opt.verifyPolling`、前端 `opt.getToken`、固定鍵 `__sysToken__` | **完成(2026-10-23,待發布)** | **R11**、R04 | `unit-server-verify-polling`(31)、`unit-client-get-token`(11)、`api-broadcast-verify-polling`(4,埠 8098) |

| **觀察回調 `opt.onTrace`**(前端:start/tick/request/result/stop;伺服端:alive 轉交/prune/stop;兩端共用:emit/deliver/report):測試以事件同步而非固定等待 | **完成(2026-10-29,待發布與主控核可事件命名)** | **R13** | `unit-trace-client`(12)、`unit-trace-server`(9);C 類測試改寫:`unit-listener-error`、`unit-server-clear`、`unit-client-construct`、`unit-server-construct`、`unit-server-verify-polling`、`api-broadcast-polling`、`api-broadcast-verify-polling` |
| **診斷輸出經 wsemi `getDiag`**(預設只輸出標籤與安全摘要、不含錯誤值;兩端 `opt.logDetail`/`opt.funLog`;token 遮罩;監聽器拋錯由本套件自行攔截不交 wsemi `evEmit`) | **完成(2026-10-31,待發布;破壞性:console 輸出格式)** | **R14** | `unit-diag-output`(27);`unit-listener-error` 2 案斷言改為本套件標籤 |

## 已知缺口(皆為刻意不修或範圍外,詳見規則帳本第 2 節)

- L1 通訊物件不支援 opt.signal 時,停止後其請求照常完成或重試.
- L3 傳遞為至多一次.
- L9 鉤子不內建逾時;L10 拒絕不限流;L11 未注入 verifyPolling 時預設放行(JSDoc 與 README 已載風險).
- L13(broadcast-run03 外審 sol#2 提出,既有,待裁示)鉤子結算慢於 10 秒在線逾時時,放行結果於結算時才生效、取用當時之佇列;若期間 clientId 已被他人重新綁定並累積佇列,舊驗證之輪詢會取走該佇列.根除需讓每次驗證綁定在線代次(涉及鉤子行為),本輪不動;JSDoc 與 README 已載.
- (已解決,broadcast-run02,主控 2026-10-24 裁定)輪詢輸入中的 `__sysToken__` 一律剝除,不論是否提供鉤子:含該鍵者取副本去鍵後交付、不改動原物件;不含該鍵者原物件交付(R11-4).

## 待辦與下游

- 下游(R15,2026-12-20,靜態讀碼,未實跑下游測試):①w-serv-webdata 之 `test/api-servdata.test.mjs` 依賴首輪晚於伺服端定時資料更新(2000ms)之時序,升版後預期轉紅,須由該套件改為事件同步;②w-serv-webdata 之 `genPollingGate` 以首次放行之輪詢綁定 clientId 與身分,若首輪時 `getToken` 同步回傳非字串(token 尚未備妥而回傳 undefined)且伺服端允許匿名輪詢,首輪帶空字串而綁成匿名身分、其後帶 token 之輪詢被拒至離線逾時(約 10 秒);`getToken` 回傳 Promise(如 async 函數)者首輪等其 resolve 後才發出,不受此影響;使用端同步回傳者應確保回傳時 token 已可取得(2026-12-21 bc1424 更正原「token 須於建構時即可取得」之敘述,行為未變).
- 待裁示(R14,2026-10-31):①`error` **事件**之 `err`(使用端監聽者取得者)是否依 D3 經 `diag.err` 遮罩——本輪不改,維持原值(身分不變;JSDoc、README 已載「使用端自行輸出須自行處理」);②wsemi `evEmit` 提供診斷輸出之注入點後,本套件 `genEeEmit.mjs` 之 funEmit 攔截可移除(目前為不改 wsemi 之等價作法).
- 下游(R14):w-serv-webdata、w-sync-webdata、w-serv-hapi 之測試對本套件之 `error` 事件內容(`{ msg, err }`)與觀察回調 `report`(`via:'event'`)之斷言不受影響(grep 未見其斷言本套件 console 文字;未實跑下游測試);w-serv-webdata 現以 `{ verifyPolling, onTrace }`(`WServWebdataServer.mjs:531`)與 `{ getToken, onTrace }`(`WServWebdataClient.mjs:293`)建構本套件,未轉傳 `logDetail`/`funLog`,故本套件之診斷輸出於其堆疊內走預設(安全摘要);若要使其 `logDetail`/`funLog` 涵蓋本套件之診斷輸出,須於該兩處加傳(下游自行決定,非必做;w-serv-hapi、w-sync-webdata 不直接建構本套件).

- 下游(broadcast-run03,R12):w-serv-webdata 主責 agent 實測(`webdata-run01-修正報告.md` L22 ③)之「離線後 `clientLeave` 先發出、佇列後刪,約 1 秒內他人以同一 clientId 重新綁定可取得遺留廣播」已由本套件 R12 處理(待發布);w-serv-webdata 端不必改,升版後即生效.

- 下游(tm-broadcast,R13):w-serv-webdata(27 項等本套件 2 秒輪詢之固定等待)、w-sync-webdata、w-serv-hapi 之測試於本套件發布後可改引用兩端 `opt.onTrace`(事件列舉見兩端 JSDoc 與 README);`prune.removed` 為保底路徑之計數,正常恆為 0.
- T1 前端「連線→未連線」反向事件(日後另案).T2 既有測試檔內重複之 delay/poll 可收斂.T4 見規則帳本(`unit-server-leave-queue` 真實時間情境改假時鐘;輪詢上限型 `waitFor` 逐步改等事件).
- **下游必做(L12)**:w-serv-webdata 之資料通道(`src/WServWebdataServerExec.mjs:264-285` 之 `execFun`)對 `[sys:polling]` 會同步回 `invalid token`/`invalid input`;本套件提供鉤子後回覆為非同步,該通道會先結算而使輪詢失敗,故改 w-serv-webdata 時須讓其略過 `[sys:polling]`.
- 下游:w-serv-webdata 須注入 `verifyPolling`(以其 `getUserIdByToken` 判斷)並由其前端提供 `getToken`;本套件發布後才改 w-serv-webdata(建議檔「三、後續」).自有套件庫內唯一使用端為 w-serv-webdata(`new WServBroadcastServer(inst)` / `new WServBroadcastClient(inst)` 皆不帶 opt,新增選項不影響其現行用法).
