# 累積經驗:E22～E34(2026-10-23 至 2026-10-31)

本檔為 `experience.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

### E22 新增「選項由使用端注入」類功能之驗證手法:單點變異複本＋同批測試(2026-10-23,broadcast-run01)

- 情境:提示詞要求「修前紅」並以變異驗證證明「拿掉鉤子呼叫」「把鉤子移到副作用之後」各被抓到.
- 事實:於 `./tmp/<輪>/mut/<名>/` 複製 `src` 與 `test`(`node_modules` 由上層解析),對複本之 src 做單點字串替換(斷言 old 恰出現一次、依檔案換行處理多行),以同一批新測試跑 mocha `--no-parallel --exit`;基準用 `git archive --format=tar HEAD src` 解到複本(GNU tar 會把 `C:` 當遠端主機,須以相對路徑加 `-C`、`cwd` 設為 repo 根).19 個複本約 3.5 分鐘.含 1 個等價變異作對照(預期存活),證明判定不是一律「失敗即抓到」.
- 做法:變異腳本寫成 `./tmp/*.mjs` 並以 quiet-run 執行;「移到副作用之後」之變異要真的讓副作用先發生(寫佇列、呼叫在線偵測),測試才有東西可抓——該格由「鉤子執行當下 getMessages/getClients/事件尚為空」之案抓到.

### E23 紅燈時未走到 clearBroadcast 的測試會讓 mocha 掛住(2026-10-23,broadcast-run01;同 E19)

- 事實:新測試對修前程式跑紅燈時,斷言失敗跳過末尾之 `srv.clearBroadcast()`,殘留 setInterval,不加 `--exit` 的 mocha 掛住(quiet-run 卡了 5 分鐘,須 `taskkill /T` 掉自己的 mocha 並回驗).
- 做法:測試檔以 `made` 陣列記錄所建實體,於 `afterEach` 一律 `clearBroadcast()`(可重複呼叫);臨時跑紅燈或變異時加 `--exit`.

### E24 WConverhpClient 不採 opt.clientId(2026-10-23,broadcast-run01)

- 事實:`new WConverhpClient({ ..., clientId: 'x' })` 之 `clientId` 被忽略(實測伺服端見到隨機字串);本套件前端讀的是**通訊物件上之屬性** `instWConverClient.clientId`(JSDoc 所載).
- 做法:測試或使用端要自訂前端識別,於建構 WServBroadcastClient 之前先 `cli.clientId = '...'`.

### E25 同步處理改為「先 await 驗證、再使用輸入」時,輸入須先快照(2026-10-23,broadcast-run01 外審)

- 事實:初版 `verifyPolling` 只把 `cloneDeep(input)` 給鉤子,放行後仍用原 `input`(`{ ...input }` 剝 token)與先前讀出之 clientId.外審(sol)指出五種形狀,皆讀碼屬實:①clientId 為 getter、每次讀取不同 → 檢查之值≠使用之值;②同一事件物件上其他 execute 監聽共用同一 input,於 await 期間可改動它;③淺拷貝使循環/巢狀參照仍帶 token;④放行後展開輸入時才拋錯(在 try 之外)→ `.catch` 只發事件、請求永不結算;⑤await 之後才發生的錯誤路徑須自己拒絕請求,不能只靠同步版的 try/catch.
- 做法:凡「await 驗證 → 使用輸入」之流程,進入時即快照(`cloneDeep`,保留循環參照),clientId、驗證輸入、交出之 data 皆取自快照,放行後不再讀原物件;敏感鍵直接在快照上刪;驗證鏈之 `.catch` 要拒絕請求並防範再拋.以 Proxy 計讀取次數之案(`放行後不再讀取原輸入物件`)當結構性釘選.

### E26 測試鎖被他套件長時間占滿時(2026-10-23,broadcast-run01)

- 事實:兩個 web-tests 槽被 w-web-api、w-web-perm 之 e2e 占用逾 20 分鐘,`quiet-run --lock` 在背景工具呼叫的 10 分鐘上限前都拿不到;`--release-stale` 只回收本套件之殘留鎖,對他套件之鎖回報「仍在執行,不動」.
- 做法:不要為每次測試各排一次隊;把要連跑的次數寫成腳本(`tmp/.../runn.mjs`,於同一次持鎖期間連跑 N 次 `npm test`),以 `run_in_background` 且 `timeout: 7200000` 排一次,再分段輪詢結果檔.排隊期間檔案若會被改(例如要先取「修前紅」),先把修前之 src 與測試複製到 `./tmp/<輪>/red/` 再排,以免排隊中途改了碼而紅燈變綠燈(broadcast-run02 作法:紅燈、變異、全套合為一支持鎖腳本 `suite.mjs`).

### E27 「保護只在選項啟用時才生效」會在設定缺漏時外洩;以相容為由保留需明列後果並交主控裁(2026-10-24,broadcast-run02)

- 事實:run01 為遵守〈不得改變〉,只在提供 `verifyPolling` 時剝除輪詢輸入中的 `__sysToken__`;提供 `getToken` 的前端遇到未設鉤子的伺服端(版本錯置或漏設)時,token 仍會進入 `clientEnter`/`clientLeave`/`getClients` 之 data.我將其列為待裁示(broadcast-run01 報告第八節),主控裁定一律剝除.實作成本低:含自有鍵者取副本去鍵,不含者 `snap === input` 原物件交付,相容影響只限含該鍵之輸入.
- 做法:涉及憑證/敏感欄位的處理,預設要 fail-safe(不依賴另一個選項是否啟用);若〈不得改變〉與此衝突,先列後果與最小相容方案請裁示,不自行取捨.判定「含該鍵」看**自有鍵是否存在**而非值之真偽(前端非字串 token 會送 `''`).

### E28 「修前紅」要先查相位:離線時點與 1 秒修剪計時器同相時,修前行為會偶然轉綠(2026-10-24,broadcast-run03;同 E18)

- 事實:修前行為(`leave` 時不刪佇列,靠 `setInterval(…,1000)` 於離線後最多 1 秒才刪)之重現取決於「離線時點」與「修剪計時器週期點」之相位.在線逾時約為首次輪詢後 10 秒,而修剪計時器自建構起每整秒一次,兩者皆由同一參考時刻導出而幾乎同相:變異 M1(=修前)在未錯開時 6 次跑中 2 次未完整重現(4/4、4/4、2/4、4/4、4/4、**0/4**),0/4 那次整份誤綠.首次輪詢前延後 500ms 使離線時點落在兩次修剪之中間後,M1 連 3 次皆 4/4 紅.
- 做法:測試修前行為若依賴計時器相位,先把待觀察事件放在兩次週期之間(延後起點),再下「修前紅」之結論;變異複本要連跑多次(≥3)確認紅燈穩定;探測點用 `setImmediate`(同輪 timers 之後)比 `setTimeout(…,5)` 更貼近「監聽返回後立即」且較不受負載影響.
- 另:`clientLeave` 經 `Ge` 以 1ms timer 脫勾派發,「同步段內先刪後 `eeEmit`」與「先 `eeEmit` 後刪」不可區分(等價變異,M3/M5 存活);可抓的是「刪除晚於派發」(M2:延後 20ms 刪)與「不刪」(M1).寫變異時先判斷哪些順序在脫勾下可觀察.

### E29 計時器相關測試改以 `opt.onTrace` 事件同步(2026-10-29,tm-broadcast;規格 dspec/計時器相關函數之觀察回調與測試.md;規則 R13)

- 事實:本套件計時器=前端輪詢 `setInterval`、伺服端修剪 `setInterval`、在線偵測(wsemi `alive`,偵測 50ms、逾時 10s、進入 1ms 脫勾)、事件派發 1ms 脫勾(`genEeEmit`→`evEmitDelay`).改造前 C 類測試以 `delay(N)` 當同步點,遇負載計時器延遲即偶發失敗(E11 同型).
- 做法:兩端 `opt.onTrace`;**派發層(`genEeEmit`)單一擁有 `emit`/`deliver`/`report`**,測試只需等 `deliver` 或 `report`;`wsemi` 之 `alive` 事件經伺服端轉交(欄位 `evType`,因事件欄位名不得為 `type`).伺服端停止後補發事件之 `deliver` 在 `stop` 之後,屬規格〈停止後不再通知〉之刻意例外,JSDoc 已載.
- 設計取捨:不加 `drop`(停止閘門丟棄)事件——它必然發生在停止之後,違反〈停止後不再通知〉;否定斷言(停止前已排定者不派發)改用「排定在先之計時器必先於其後才排定且到期較晚者觸發」之順序性,以短等待(`delay(5)`)涵蓋單階 1ms 計時器,連鎖計時器(在線偵測 1ms→派發 1ms)改假時鐘.
- 驗證:停止後 `error` 監聽器自身拋錯時,wsemi 在 `evEmit` 之 catch 內同一堆疊 `console.error`,測試等 `deliver`(`ok:false`)後續行(微任務,堆疊結束後),故 `console.error` 已發生.

### E30 `mock.timers.tick(n)` 不是逐毫秒推進,連鎖計時器與 `Date.now()` 會錯(2026-10-29,tm-broadcast)

- 事實:實測 `tick(120)`:時鐘先跳至 120,其間新排定之 1ms 計時器 `runAt=121` 不執行,且回呼內 `Date.now()` 恆為 120(`[["a",120],["i",120],["i",120]]`,證據 `tmp/tm-broadcast/probe-mock.mjs`).在線偵測以 `Date.now()` 判逾時、派發為 1ms 連鎖計時器,故一次 `tick(10100)` 不可用.
- 做法:`test/tools/helpers.mjs` 之 `advance(ms)` 逐毫秒 `tick(1)`(10100 次仍是毫秒級);任何用 `mock.timers` 推進連鎖計時器或時間敏感回呼者一律用它.

### E31 真實 WConverhpServer 之就緒:無事件、無 Promise,改連線探測(2026-10-29,tm-broadcast)

- 事實:`WConverhpServer` 內 `pmStart` 只供其 `stop()` 等待,未對外;啟動失敗(埠被占)只發 `error` 事件.原測試 `delay(500)` 當就緒.
- 做法:`test/tools/serverReady.mjs` 之 `waitServerReady`:臨時掛一個只回應探測函數名之 `execute` 監聽,以 `WConverhpClient`(`retryMain: 0`)經 HTTP 發探測,`waitFun`(20ms 週期)重試,啟動失敗事件轉為拋錯;就緒後移除監聽(否則「只有本套件之監聽時停止後得 no listener」一案之前提被破壞).走完整協定,埠被他行程占用時對方不會回應本協定,不致誤判就緒.

### E32 多套件同時派工時 `--lock-exclusive` 排隊可達數十分鐘;負載試驗分三次取鎖更久(2026-10-29,tm-broadcast)

- 事實:同批 A 的 5 個套件各需獨佔鎖跑負載試驗;本套件基準自 06:05 排隊、06:28 才取得,三段(CPU/lag/重度)各自取鎖.
- 做法:基準與派子代理前先排隊(規格 P7);三段盡量以**單一** quiet-run 包一支串三段之腳本取一次鎖(本輪中途改為此做法,`tmp/tm-broadcast/stages.mjs` 一次鎖內串全套驗證、基準、改造後三段;取鎖等待 25 分,持鎖 32 分);等鎖期間做不需跑測試之工作(文件、腳本、standalone 探測).
- 陷阱一:**一般 `--lock` 在任何他套件之獨佔等待登記存在時不得取鎖**(`quiet-run.mjs` 之 `pendingPid()`),他套件之獨佔試驗輪流時一般測試可被餓死 1 小時以上;需要跑測試時把「全套＋變異」併入同一次 `--lock-exclusive`(持鎖約 12 分)比等一般鎖可靠.
- 陷阱二:**背景指令之 `timeout` 含取鎖等待**——以 `timeout: 3300000`(55 分)啟動之 quiet-run,排隊逾 55 分即被工具終止,排隊位置歸零(本輪 07:58 排隊、08:53 被終止,恰在他套件之獨佔輪替前);排隊類指令一律用背景最長 `7200000`.
- 陷阱三:變異驗證若變異使計時器殘留(如修剪計時器不清除),mocha 不結束而卡住;變異腳本之 mocha 一律加 `--exit`.

### E33 wsemi `evEmit` 於監聽器拋錯時直接 `console.error` 原值且無注入點,本套件在派發函數內自行攔截(2026-10-31,broadcast 第 158 項;規則 R14)

- 事實:`evEmit.mjs:92-101`:監聽器同步拋錯時,有 error 監聽者且事件名非 error 才 `emit('error', {fun:'listener',...})`,否則(無 error 監聽者、error 事件本身之監聽器拋錯、通報時 error 監聽器亦拋錯)`console.error('[wsemi <tag>] listener of ... threw:', err)`——輸出所拋之原值,`opt` 只有 `funSettle`/`funEmit`/`tag`,無診斷輸出之注入點.本套件原只改了 `genEeEmit` 自己之 `report`(`console.error(msg, err)`),這三條 wsemi 路徑仍輸出原值(修前紅證據:`[wsemi w-serv-broadcast] listener of 'clientEnter' threw: Error: boom tok-…`).
- 做法:`funEmitOf` 內以 try/catch 自行攔截 `ev.emit` 之拋錯並通報,使傳給 `evEmitDelay` 之 `funEmit` **永不外拋**(最外層再包一層 try/catch,內部失敗亦診斷輸出,label `internal error`),`evEmit` 之 catch 不可達.不改 wsemi(不得改他套件);wsemi 若日後提供診斷輸出之注入點,可移除此攔截(列待裁示).
- 陷阱一:`deliver` 觀察事件對「本套件自發之 error 且無 error 監聽者」**不發**(該路徑在 `deliver` 之前返回,只發 `report`),測試以 `deliver name:'error'` 為同步點會逾時;無監聽者之自發 error 用 `report`(`src:'error'`,`via:'console'`),有 error 監聽者用 `deliver`.
- 陷阱二:getDiag 之 `safe` 只收 `SAFE_KEYS`(`['src','name']`)與 `errType`/`errCode`,白名單外之鍵(如 `err`、`detail`)被丟棄——故「摘要夾帶值」要靠變異(M9:同時放寬白名單與 safe 內容)才測得到,單改 safe 內容為等價變異.
- 陷阱三(同 E23、E32):修前紅之第一次執行因新測試於斷言失敗時未走到 `clearBroadcast`/`cli.clearBroadcast()`,殘留計時器使 mocha 不結束,quiet-run 掛滿 `--timeout 600`(10 分 24 秒)並須以 `taskkill /F /T /PID <mocha>` 收掉自己之行程;紅燈驗證之 mocha 一律加 `--exit`.

### E34 診斷輸出之 token 遮罩要「記住見過之 token」,通用規則不足(2026-10-31,broadcast 第 158 項)

- 事實:`getDiag` 之通用規則只認憑證樣式(網址帳密、`Bearer`、`password`/`token` 鍵之值);錯誤訊息內之裸 token 字串(`lookup failed for tok-Zq83mXk2`)只有 `secrets` 內之 `values` 才會遮.伺服端之 token 為輪詢輸入 `__sysToken__`、前端為 `getToken` 所得,皆為每請求/每輪不同,故用有界集合(上限 64,淘汰最舊)+函數形式之 `secrets`(每次輸出取當下清單);`remember` 在驗證/送出之前呼叫.
- 驗證:變異 M5(伺服端不記住)、M6(前端不記住)皆被 `logDetail`/`funLog` 之 token 遮罩案抓到.
