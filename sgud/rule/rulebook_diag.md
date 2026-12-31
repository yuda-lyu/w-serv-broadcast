# 規則帳本:觀察回調、診斷輸出與測試對照

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### R13 計時器相關函數提供觀察回調 `opt.onTrace`,測試以事件同步、不以時間同步(2026-10-29 主控任務 20261029050859 之 tm-broadcast;全規格見主控之 dspec 規格〈計時器相關函數之觀察回調與測試〉P1~P7,本節只記本套件之落地,不重述規格)

- 緣由:輪詢、在線偵測、修剪與 1ms 脫勾派發皆由計時器驅動,以「等 N 毫秒後斷言」同步者於負載下計時器延遲而偶發失敗(經驗 E11:`timePolling 30`、200ms 內至少 2 則 error,平行跑第 4 次只得 1 則).
- 規則:
  1. 兩端建構子皆收 `opt.onTrace`(選用,JSDoc 列舉事件),事件為凍結之 `{ type, ... }`、欄位皆原始值、不帶接收者呼叫、回調拋錯與回傳 rejection 皆忽略、回傳值不用;於狀態改完之後才呼叫,回調內所見之 `hasClient`、`getClients`、`getMessages` 一致(2026-12-28,離線者見 R12〈觀察回調內〉);未給或非函數時不組事件物件(`getTrace` 回 null,各站點 `if (trace)`);以 `rd('onTrace', null, isfun, …)` 讀取後才交給 `getTrace`,給了非函數或讀取拋錯者 `opt.debug` 時提示一次(2026-12-24);**單一擁有者** `wsemi/src/getTrace.mjs`,本套件不自寫等價實作.
  2. 派發之三種事件(`emit`、`deliver`、`report`)由 `src/genEeEmit.mjs` 單一擁有(兩端共用,傳入 `opt.trace`);兩端各自之事件在各自站點.**停止後不再通知**,例外:停止當下已在進行之那次派發之 `deliver`/`report`,與伺服端補發事件之 `emit`/`deliver`/`report`;停止閘門丟棄之事件不通知;回調內停止者其後動作之判斷見 R16.
  3. 測試以「等第 N 個事件」為同步點(`test/tools/tracer.mjs` 之 `genTracer`:`wait(cond, n, from)`,防懸置上限用模組載入時保存之真實 `setTimeout`);不以固定等待後斷言肯定結果.否定斷言(未派發某事件)之觀察窗只在「排定在先之計時器必先於其後排定且到期較晚者觸發」成立時用短等待(如 `delay(5)`),連鎖計時器(在線偵測 1ms 後再派發 1ms)改假時鐘.
  4. 在線逾時(固定 10 秒)、修剪(1 秒)本身即規格者以 `node:test` 之 `mock.timers`(含 `Date`)驗證,**逐毫秒推進**(`test/tools/helpers.mjs` 之 `advance`):單次 `tick(n)` 時鐘先跳至終點,其間新排定之計時器不執行且 `Date.now()` 為終點值(2026-10-29 實測).
  5. 真實伺服器(`WConverhpServer`)之就緒不用固定等待,亦不以連線探測:`test/tools/serverReady.mjs` 之 `waitServerReady(srv, getStartError)` 等 `srv.ready`,結果不是 `true` 即拋錯並帶出啟動錯誤(2026-12-24 改;原以 `WConverhpClient` 發探測請求,當時通訊物件尚未提供 `ready`).
  6. 每個加 `onTrace` 之函數補 P3/P4 案(五種回調:未傳、紀錄器、拋錯、回傳 rejection、非函數):`test/unit-trace-client.test.mjs`、`test/unit-trace-server.test.mjs`.
- 事件列舉(型別/欄位):前端 `start(ms)`、`tick(n, skipped)`、`request(n, token)`、`result(n, ok, reason〔ok|invalid|error〕, msgs?)`(`msgs` 不計告知記號之該則,R18)、`stop(inflight)`;伺服端 `alive(evType〔enter|leave|tick|stop〕, key?, now?, size?)`、`prune(queues, removed)`、`stop(final)`;兩端共用 `emit(name, final)`、`deliver(name, final, ok)`、`report(src〔listener|error〕, msg, via〔event|console〕, name?)`.
- 站點全集(盤點:`grep -n "setInterval\|setTimeout\|evEmitDelay" src/*.mjs`):前端輪詢計時器(`Cl` 之 `t = setInterval`)、前端首輪計時器(`Cl` 之 `tFirst = setTimeout`,`clearBroadcast` 以 `clearTimeout(tFirst)` 清除;R15)、伺服端修剪計時器(`Sv` 之 `t = setInterval`)、`genEeEmit` 之 `evEmitDelay`(兩處:排定與補發)、`alive`(wsemi 之 36 組之一,轉交其 `onTrace`).全部已套.
- 測試站點(改造前 C 類,盤點 `timer-inv01-明細表.md` w-serv-broadcast 節):`unit-client-construct:44`、`unit-listener-error` 之 server 5 案+client 4 案+輔助 `checkListenerError`×2、`unit-server-clear` 11 案、`unit-server-construct:70`、`unit-server-verify-polling:408`、`api-broadcast-polling`/`api-broadcast-verify-polling` 之 `startServer` 就緒等待.全部已改.B(牆鐘):`unit-server-clear:44`(停止至行程結束 <1500ms 牆鐘門檻,改量作用中計時器數)、`unit-server-verify-polling:550`(真實 12 秒,dt∈[8500,13500])、`unit-listener-error` 之 clientLeave(真實 10.5 秒)已改假時鐘.`unit-server-leave-queue`(原真實時間約 13 秒)於 2026-12-24 改假時鐘.未改:各檔輪詢上限型 `waitFor`(條件式等待,有上限),見 T4.
- `prune.removed` 為保底路徑之計數:離線時已先刪佇列(R12),正常運作下恆為 0,無法由輸入觸發 `removed>0`,測試只斷言 `removed: 0` 與 `queues`(`unit-trace-server` 假時鐘案:在線者之佇列每次修剪皆保留、離線後為 0).
- 測試:見第 5 節.

### R14 診斷輸出一律經 wsemi `getDiag`,預設只輸出標籤與安全摘要,不含錯誤值(2026-10-31 主控任務 20261031101856 之 broadcast,排程第 158 項;規格為主控之 dspec〈診斷輸出與遮罩〉D1~D4,本節只記本套件之落地)

- 起因:無 error 監聽者時 `console.error('[w-serv-broadcast] msg', err)` 輸出 error 事件之 `err` 原值(伺服端為 `verifyPolling` 之回傳值/所拋之值,前端為 `getToken` 所拋之值或不合協定之回應原值,可能含 token 或使用者識別);另 wsemi `evEmit` 於「監聽器拋錯且無 error 監聽者」、「error 事件本身之監聽器拋錯」、「通報時 error 監聽器亦拋錯」時亦以 `console.error` 輸出所拋之原值(wsemi 無注入診斷輸出之介面,見下).
- 規則:
  1. 本套件之診斷輸出(`console.error`、`console.warn`、`console.log`)一律經 `src/genDiag.mjs` 之 `diag`(wsemi `getDiag` 實例,D1 單一實作),src 內除該檔外不得直接呼叫 `console`.預設只輸出固定標籤 `[w-serv-broadcast] <msg>` 與安全摘要 `{ src, name?, errType, errCode? }`,啟動提示為 `{ fn, reason }`(`SAFE_KEYS=['src','name','fn','reason']`;`errType`/`errCode` 由 `diag.brief` 依 wsemi 白名單),**不含值**(D2);`opt.logDetail===true` 輸出遮罩後之細節;`opt.funLog(label, safe, detail)` 給予時只交給它(`noDetail` 者二引數).
  2. 兩端建構子收 `opt.logDetail`、`opt.funLog`,由 `checkOptLog(rd)` 以寬鬆之 `rd` 讀取(2026-12-24 改;原於建構時拋 `invalid opt.logDetail`/`invalid opt.funLog`):給了而型別不合(logDetail 非原生布林、funLog 非函數)或讀取拋錯者視為未給、取預設(`false`、無),不拋錯;`opt.debug` 恰為 `true` 時各提示一次,全文為 `[w-serv-broadcast <端>] invalid opt.logDetail: must be a boolean, using default false`、`[w-serv-broadcast <端>] invalid opt.funLog: must be a function, using default none`(`<端>` 為 `WServBroadcastServer`、`WServBroadcastClient`).理由:診斷輸出之設定給錯不影響安全,不應使服務無法啟動;與 w-serv-webdata、w-serv-hapi 一致.opt 本身不是一般物件者由 `verifyPolling`、`getToken` 之嚴格讀取拒絕(R11-7).
  3. 遮罩:`getDiag` 之通用規則(憑證樣式、`Bearer`、`password`/`token` 鍵等)＋本實例見過之 token(伺服端:輪詢輸入之 `__sysToken__`,前端:`getToken` 所得,含逾時後才得到者)——`remember(token)` 記於有界集合(上限 64,淘汰最舊),`secrets` 為函數形式,每次輸出取當下清單(同 w-serv-webdata 之 token 簿作法);伺服端只記長度與名額檢查皆通過者(單則不超過 16384 字,R17),該次輪詢之失敗通知(驗證不放行、處理失敗、回覆失敗)另以 `eeEmit.withToken(token, …)` 帶出自己之 token,輸出時以 `diag.with` 併入遮罩清單(2026-12-24):驗證期間與派發前之 1 ms 內,其他輪詢之 token 會把在途者自清單淘汰(例如 100 個輪詢同時被拒絕),而鉤子之錯誤或回傳值可能含該 token.新增會帶出該次輪詢之錯誤者,一律走 `withToken`.
  4. **監聽器拋錯由 `genEeEmit` 之派發函數(funEmit)自行攔截與通報,不交給 wsemi `evEmit`**(wsemi 之 `evEmit.mjs:96,101` 直接 `console.error` 原值、無注入點;不得修改 wsemi,故在本套件使 funEmit 永不外拋,`evEmit` 之 catch 不可達):①停止後(含補發事件)、②拋錯者為 error 監聽器本身、③無 error 監聽者 → 診斷輸出(`src:'listener'`,`name:事件名`,label `listener of event[x] error`);④其餘(有 error 監聽者、停止前)→ 仍發 `{ msg:'listener of event[x] error', err }` 之 error 事件(內容為原值);⑤error 事件之監聽器於通報時再拋錯 → 該拋錯診斷輸出(label `listener of event[error] error`),觀察回調先通知此(`name:'error'`,`via:'console'`)再通知原事件之 `via:'event'`;⑥funEmit 內部失敗(例如事件物件之 `listenerCount` 拋錯)→ 診斷輸出 label `internal error`,觀察回調 `report`(`src:'error'`,`msg:'internal error'`,`via:'console'`).
  5. 不變:error 事件之內容 `{ msg, err }` 與 `err` 之身分(原值,不遮罩——監聽者為使用端程式;使用端自行輸出時須自行處理,JSDoc 與 README 已載);停止閘門、deliver 先於 report 之順序、`emit`/`deliver` 觀察事件;有 error 監聽者時不輸出.
- 站點全集與判準(盤點:`grep -rn "console\." src/*.mjs` 只應命中註解與 JSDoc,無執行碼;`grep -rn "diag(" src/*.mjs`):

| # | 站點 | 路徑 | 判準 |
|---|---|---|---|
| S1 | 原 `genEeEmit.mjs:65` `report` | 本套件自發 error 且無 error 監聽者(伺服端 `failPoll`/`verifyPolling` 拒絕與拋錯/輪詢處理失敗;前端 `failPolling`) | 屬實,已套(`report(...,'error')`,`genEeEmit.mjs:121`) |
| S2 | 原 `genEeEmit.mjs:76-82` | 停止後之監聽器拋錯(含補發事件) | 屬實,已套(`reportListener`,`:86`) |
| S3 | wsemi `evEmit.mjs:96`(經 `evEmitDelay`) | 監聽器拋錯且無 error 監聽者(停止前) | 屬實(wsemi 輸出原值),已套:funEmit 攔截(`:70`) |
| S4 | wsemi `evEmit.mjs:96`(`name==='error'`) | error 監聽器自身拋錯 | 屬實,已套(同 S3) |
| S5 | wsemi `evEmit.mjs:101` | 通報時 error 監聽器亦拋錯(輸出兩個原值) | 屬實,已套(`:82`) |
| S6 | `WServBroadcastServer.mjs:161-163` | 建構提示(固定字串,無外來值):已改用 evem 建立之事件物件 | **不屬實**(無值外洩);仍改經 `diag`(預設輸出不變,使 `funLog` 取得全部診斷輸出).於各選項皆檢測完後才輸出,次序為選項之提示(S12)→ 本則 → 啟動提示(S11);選項給錯而建構拋錯者不輸出(2026-12-28) |
| S7 | 前端 `src` | 無 `console.*` | 不適用 |
| S8 | README、JSDoc 範例、`scl.mjs`、`srv.mjs`、`web.html`、`test/**` 之 `console.log` | 使用端範例碼/測試輔助,非套件輸出 | 不改;README 加註 error 事件內容不遮罩 |
| S9 | 套件外:通訊物件(w-conver-hapi)自身之輸出 | 本套件不控 | 範圍外 |
| S10 | 依賴 wsemi `alive.mjs:218` `console.log('trigger need key')` | 固定字串,無值;只在 key 非有效字串時,本套件於 `ea.trigger` 之前已拒絕非字串/空 clientId(R02) | 不屬實(無值且不可達) |
| S11 | `WServBroadcastServer.mjs:557-559` | 啟動提示:未給 `verifyPolling`(含拼錯鍵名)時,於建構之全部步驟完成後恰輸出一則,label 為 `[w-serv-broadcast] no verification is set, anyone who can connect can use this service; set opt.verifyPolling to require it`,摘要 `{ fn: 'w-serv-broadcast', reason: 'noVerifyPolling' }`,預設走 `console.warn`;不受 `opt.debug`、`opt.logDetail` 影響,行為仍為放行(D4) | 固定字串、無外來值;已套(2026-12-24).摘要鍵名同 `getOptReader` 交給 funLog 者,使用端可用同一個鍵篩選 |
| S12 | `opt.debug` 之提示(wsemi `getOptReader` 自行輸出) | 只含鍵名與種類描述,不含值;有有效之 `funLog` 時交給它,否則 `console.warn`;同一鍵每行程只提示一次,每行程合計至多 256 種(wsemi `_numOpt.mjs` 之 `WARNED_MAX`,同行程各套件共用),滿後之新種類不提示 | 不經 `diag`(由 wsemi 擁有);本套件只宣告 `OPT_KEYS`.刻意不套:傳 `ropt.warned` 使本套件自有一份去重表(2026-12-30,bc1871;全部自有套件同一裁定),只於 README、JSDoc 載明 |

- 不涵蓋(待裁示,見報告):①`error` **事件**之 `err`(使用端監聽者取得之內容)是否依 D3 經 `diag.err` 遮罩——本輪不改(會改變 `err` 身分,既有契約與測試釘選原值);②wsemi `evEmit` 提供診斷輸出注入點(`funReport`/`diag`)後,本套件之攔截可移除(`genEeEmit.mjs:funEmitOf`),本輪不動 wsemi,列入報告待裁示,由主控決定是否對 wsemi 提建議.
- 測試:`test/unit-diag-output.test.mjs`(40 案)、`test/unit-listener-error.test.mjs`(2 案斷言由 wsemi 字樣改為本套件標籤).變異 13 項見報告.

## 5. 測試對照

| 測試檔 | 層 | 規則 | 案數 |
|---|---|---|---|
| `test/broadcast.test.mjs` | api(真 w-conver-hapi,`listen(0)` 取空埠;檔名未帶層級前綴) | R01、R02 之正常路徑 | 1 |
| `test/unit-client-first-poll.test.mjs` | unit(含假時鐘) | R15(首輪立即、時點、不重入、首輪前停止、無計時器警告)、R07 | 6 |
| `test/unit-client-construct.test.mjs` | unit(部分假時鐘) | R04(含 opt 本身、opt.debug、通訊物件之判定)、R05、R02(clientId 長度與提示、讀取即拋錯)、R13-1(onTrace 給錯之提示)、R01(進度回呼) | 24 |
| `test/unit-client-abort.test.mjs` | unit | R10(U-1~U-3) | 3 |
| `test/unit-client-abort-noac.test.mjs` | unit(子行程) | R04、R10(U-4') | 1 |
| `test/unit-client-response.test.mjs` | unit | R02(含空洞之陣列)、R06 | 8 |
| `test/unit-client-clear.test.mjs` | unit | R01、R07 | 9 |
| `test/unit-server-construct.test.mjs` | unit | R04(含 opt 本身、opt.debug、讀取順序、通訊物件之判定)、R14-S6(提示之次序)、R13-1(onTrace 給錯之提示)、R08(重建) | 19 |
| `test/unit-server-polling-input.test.mjs` | unit | R02(clientId 長度)、R03、R09、R11-3(未注入者不讀其他欄位)、R11-4(data 只含 clientId)、R18-11(交出者為副本) | 12 |
| `test/unit-server-rebuild.test.mjs` | unit | R08(停止後立即重建:補發先於掛載送出、先掛者恰一次、已送達者不重送、補發監聽內重建、先行送出途中又建構、選項給錯、監聽器拋錯、只及同一事件物件) | 8 |
| `test/unit-server-data.test.mjs` | unit | R18-12(`broadcast`、`getMessages` 複製失敗;停止後;驗證用之輸入;`undefined` 與空洞) | 6 |
| `test/unit-server-clear.test.mjs` | unit | R01、R07(含驗證在途、複製與讀取輸入期間之停止) | 34 |
| `test/unit-server-max-clients.test.mjs` | unit(假時鐘) | R17(名額、彙總通知)、R16(prune 回調內停止) | 18 |
| `test/unit-listener-error.test.mjs` | unit | R01(拋錯隔離、error 形狀、Q2) | 17 |
| `test/api-broadcast-polling.test.mjs` | api(真 w-conver-hapi,每案 `listen(0)` 取空埠,各案循序) | R01、R02、R09(describe「api broadcast polling」4 案);R10、L1(describe「api client stop」A-1~A-8,前端於子行程) | 12 |
| `test/unit-server-verify-polling.test.mjs` | unit(時限與在線期限為假時鐘) | R11(伺服端 verifyPolling、時限、data)、R11-9(驗證期間重新進入)、R02(token 長度)、R04(建構)、R07(停止) | 53 |
| `test/unit-client-get-token.test.mjs` | unit | R11(前端 getToken)、R04、R06、R10(signal) | 12 |
| `test/unit-client-poll-token.test.mjs` | unit(1 案為假時鐘) | R19(送出之 token、等候一次、提示)、R14-3 | 14 |
| `test/unit-client-token-timeout.test.mjs` | unit(6 案為假時鐘) | R11(前端取得 token 之時限)、R05、R07(停止時清除計時器)、R14-3(逾時後之 token 仍遮罩) | 9 |
| `test/unit-server-mark.test.mjs` | unit(離線者為假時鐘) | R18(記號協定)、R18-11(複製失敗者下一輪判為遺失)、R11-3(取自同一份複本) | 14 |
| `test/unit-client-missed.test.mjs` | unit | R18(前端之記號與 missed)、R01(停止閘門)、R13(result 之 msgs) | 10 |
| `test/unit-missed-link.test.mjs` | unit(假時鐘;兩端以記憶體內通道相連) | R18(離線逾時、重建、回覆遺失、兩向相容、由舊換新) | 10 |
| `test/unit-server-has-client.test.mjs` | unit(離線者為假時鐘) | R18-8(hasClient)、R17-B1 | 4 |
| `test/api-broadcast-missed.test.mjs` | api(真 w-conver-hapi,每案 `listen(0)` 取空埠,各案循序) | R18 端到端(切斷回應、同一埠重建) | 3 |
| `test/api-broadcast-verify-polling.test.mjs` | api(真 w-conver-hapi,每案 `listen(0)` 取空埠,各案循序) | R11 端到端(含伺服端未提供鉤子而前端有 getToken) | 4 |
| `test/unit-server-leave-queue.test.mjs` | unit(離線情境為假時鐘) | R12(離線時先清佇列再發 clientLeave;觀察回調內之一致與重新輪詢)、R07(停止補發)、R11(注入組:驗證在途跨離線;R11-10 之 hasClient 與 getClients 確認) | 18 |
| `test/unit-trace-client.test.mjs` | unit | R13(前端 `opt.onTrace`:事件內容與順序、凍結/無接收者/原始值、P3/P4 五種回調) | 12 |
| `test/unit-trace-server.test.mjs` | unit(含假時鐘) | R13(伺服端 `opt.onTrace`:alive 轉交、prune、補發與 stop、凍結/無接收者/原始值、P3/P4 五種回調) | 9 |
| `test/unit-diag-output.test.mjs` | unit | R14(預設只輸出標籤與安全摘要:伺服端 7 路徑+內部失敗 1、前端 5 路徑;有 error 監聽者時不輸出且 `err` 原值;`logDetail`/`funLog`/`noDetail`/funLog 拋錯;token 遮罩(含未注入鉤子者、驗證期間另有多個不同 token 者)與清單之上限;建構提示;啟動提示 4 案;`logDetail`/`funLog` 給錯取預設與 `opt.debug` 提示 8 案) | 40 |
| `test/unit-client-stop-in-trace.test.mjs` | unit | R16(前端 `onTrace` 回調內停止:tick/request 各 6 案〔未給/sync/async getToken × 首輪/第 2 輪〕、result 4 案、deliver 1 案、未停止對照 1 案;通訊物件之 execute 內停止 13 案) | 31 |
| `test/unit-server-stop-in-trace.test.mjs` | unit(含假時鐘) | R16(伺服端 alive enter/leave、prune 回調內停止) | 3 |
| `test/tools/helpers.mjs` | 共用工具(非測試;`advance` 為假時鐘逐毫秒推進、`drive` 推進假時鐘直到指定之流程結束、`genBadFuns`/`genBadOpts` 等為敵意輸入之產生器,`genBuses`、`genNoMethodBus` 為 R04 通訊物件判定之有效與無效形狀) | — | — |
| `test/tools/tracer.mjs` | 共用工具(非測試;`genTracer` 記錄 `onTrace` 事件並提供 `wait(cond, n, from)`) | R13 | — |
| `test/tools/serverReady.mjs` | 共用工具(非測試;`waitServerReady` 等真 WConverhpServer 之 `ready`,啟動失敗即拋錯並帶出原因) | R13 | — |
| `test/tools/loadTrial.mjs`、`loadPreload.mjs` | 負載試驗執行器(非測試;複製自 wsemi `test/tools/`,不跨套件引用路徑) | R13(P7) | — |
| `test/tools/childClientStop.mjs` | 子行程工具(非測試;真 WConverhpClient + 本套件前端,停止後不呼叫 process.exit) | R10 | — |

執行:`npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`),2026-10-13 run02 後 73 passing;2026-10-13 夜(主控任務 20261013214634 之 run02)後 85 passing;2026-10-23 broadcast-run01 後 127 passing(85 + 新增 42);2026-10-24 broadcast-run02 後 131 passing(85 + 新增 46);2026-10-24 broadcast-run03 後 145 passing(131 + 新增 14);2026-12-20 bc1409 後 199 passing(193 + 新增 6);2026-12-21 bc1424 後 220 passing(199 + 新增 21);2026-12-24 第一輪後 277 passing,第二輪後共 302 案(改動之測試檔逐檔跑過,全套未重跑);2026-12-25 後 349 passing(新增 46,逐檔依序執行),其後補 3 案為 352;2026-12-28 sb1767 後 378 passing(352 + 新增 26);單檔:`npx mocha --no-parallel <檔> --timeout 180000`.
