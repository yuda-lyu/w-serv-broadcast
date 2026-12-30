# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.

格式:每條寫[情境 → 事實(附證據) → 做法],日期一律絕對日期.E01~E03 由全自有套件之主控 agent 移入(2026-10-13),完整探測紀錄見主控之確認報告 `w-serv-broadcast調整確認-全盤.md`(隨主控之任務資料夾存放).

### E01 前端可自訂之 clientId 被當成一般物件的鍵(2026-10-13,1.1.7 現況)

- 情境:主控 agent 核對 w-serv-webdata 之 `建議w-serv-broadcast調整.md` 時,補做對稱側(伺服端是否驗證前端輸入).
- 事實:伺服端之 `broadcastMessages` 為一般物件,以 lodash get 讀取(`src/WServBroadcastServer.mjs:94`、`:124`),以 `broadcastMessages[clientId] = []` 寫入(`:128`),clientId 直接取自前端輸入(`:120`).以 `__proto__` 當 clientId 輪詢一次,該輪詢者得 `{}`,其後之廣播對所有客戶端遺失(實測兩個一般客戶端皆收不到 m1、m3);`constructor` 只使其自身首輪得 `{}`.wsemi 之 alive 已為同一個 clientId 改用無原型物件(`wsemi/src/alive.mjs:120`).這與「冒用他人 clientId」不同:前端本來就能自訂自己的 clientId.
- 做法:以前端可控之字串為鍵的字典,一律用 Map 或 `Object.create(null)`,並以自有屬性讀取;clientId 不是非空字串者不建立在線身分.

### E02 eventemitter3 沒有 newListener,建構時之 on 於契約內不會拋錯(2026-10-13)

- 事實:eventemitter3 之 `on` 只在 listener 不是函數時拋錯(`node_modules/eventemitter3/index.js:58-60`),也不發 newListener 事件;newListener 是 Node 原生 EventEmitter 才有,而本套件要求 eventemitter3(`src/WServBroadcastServer.mjs:16`;wsemi `src/evEmit.mjs:36` 同).實測(1.1.7):傳入只有 emit 之物件,建構拋 `TypeError: instWConverServer.on is not a function`,且 Timeout 由 0 增為 1 而殘留;無 off 時 clearBroadcast 拋 TypeError,在線偵測要到客戶端逾時(停止後 10017ms)才停,並於其時發出 clientLeave.
- 做法:評估「建構中途拋錯」之情境時,先確認觸發條件在契約內;建構時之檢查要涵蓋實際會用到之方法(伺服端 emit、on、off;前端 execute).

### E03 同一 execute 通道上之註冊順序(2026-10-13)

- 事實:同一事件物件上之各 execute 監聽共用同一個 pm,先 settle 者勝(w-conver-hapi `src/WConverhpServer.mjs:1031-1071`).對所有函數名都 resolve 之監聽若先於本套件註冊,或本套件 clearBroadcast 後只剩這類監聽(例如 w-serv-webdata 之資料通道回 `{ state: 'error', msg: 'invalid token' }`),1.1.7 之前端照發 openOnce、open,收不到推播也不發 error(實測).反之,典型之應用端監聽對未知函數 reject(如 w-conver-hapi 之 execute 範例 `src/WConverhpServer.mjs:717-720`),先於本套件註冊時輪詢會被拒絕,前端看得到 error.
- 做法:診斷「前端連上卻收不到推播」時,先查同一事件物件上各 execute 監聽之註冊順序,以及各自對 `[sys:polling]` 之回應.

### E04 lodash get 之路徑語意使伺服端自己回非陣列(2026-10-13,1.1.7 現況,run01 審計)

- 情境:核對「本套件伺服端對 `[sys:polling]` 一律以陣列回覆」.
- 事實:`get(broadcastMessages, clientId, [])`(`src/WServBroadcastServer.mjs:124`)把 clientId 當路徑:a 有 2 則訊息時,clientId `a.length` 首輪得數字 `2`、`a[0]` 與 `['a',0]` 得 a 佇列之第一則訊息物件、`constructor`/`toString` 得 `{}`、`__proto__` 得 `{}` 且其後廣播對所有人遺失(實測 `tmp/run01-probe-server.mjs ids|proto` 與 inline).空字串、缺、非字串之 clientId 被 wsemi alive 拒絕(`alive.mjs:202-205`,只 console.log「trigger need key」),**不會**發 clientEnter('').
- 做法:以前端可控之值為鍵,一律 Map(或無原型物件+自有屬性讀取),不用 lodash get/set 之路徑語意;斷言「伺服端一律回 X」前,先列舉鍵之型別與語法(含 `.`、`[`).

### E05 只有本套件掛 execute 時,其他函數名之請求懸置(2026-10-13,run01 審計)

- 事實:w-conver-hapi 只在 execute 監聽數為 0 時立即拒絕(`node_modules/w-conver-hapi/src/WConverhpServer.mjs:635-654`);本套件之監聽只處理 `[sys:polling]`,其餘不 settle,於是 README 範例架構(WConverhpServer+本套件,無應用端監聽)下呼叫其他函數名會懸置至前端逾時(實測 `tmp/run01-probe-misc.mjs hang`:不掛本套件 32ms 拒絕;掛本套件 3015ms 逾時).w-conver-hapi 帳本把「接了卻不回話」定為監聽者之責(`:623-625`).
- 做法:在共用通道上註冊「只處理部分訊息」之監聽時,要檢查自己是否遮蔽了下層之 fail-fast;判斷「是否唯一監聽」用派發當下之 listenerCount,並以 isfun 守護,不新增建構期失敗型.

### E06 全盤矩陣之標籤計數:非 UTF-8 locale 下 `[^】]` 會漏字(2026-10-13)

- 事實:`grep -o "【[^】]*】"` 在預設 locale 以位元組比對;`】` 為 E3 80 91,「契」為 E5 A5 91,含 0x91 而被排除,【契約外】整格漏計(實測 M3 少 1 格).
- 做法:`LC_ALL=C.UTF-8 grep -oP "【.*?】"`,並逐表核對格數與表頭宣告一致.

### E07 前次全盤把略過之 isearr 當成設計繼承(2026-10-13,流程教訓)

- 事實:1.1.7 之全盤(`tmp/w-serv-broadcast停止與派發-全盤.md` A5)寫「後到之輪詢由資料通道回 invalid token,前端視為無訊息(`src/WServBroadcastClient.mjs:115-117`),皆不懸置」,把 `isearr` 之略過當設計;同表 B2(前端在途派發)列待討論.兩者後來分別被 w-serv-webdata、w-serv-hapi 以建議書提出.
- 做法:讀到「略過/return 早退」時,先問它擋掉的是表上哪一格、該格應然為何(§2.1-5);伺服端已承諾之語意(如停止後不派發)必須逐條拿去對前端(§2.1-4).

### E08 自審矩陣被外部複審找出之漏洞形狀(2026-10-13,run01 審計)

- 事實:156 格之自審矩陣,經獨立子代理複審找出 31 條且全部屬實(`tmp/run01-複審整合.md`).五種形狀:①只用假通訊物件推演「停止後」,漏了 WConverhpClient 於停止後仍重試並發其自身 error(實測 inflightRetry);②只看本套件之派發,漏了 eventemitter3 派發迴圈之語意——同一次派發之其餘監聽器照收、移除監聽後進行中之 execute 派發仍呼叫本監聽(`node_modules/eventemitter3/index.js:194-212`、`:274-288`);③「已測」只看測試名稱,未核其前置狀態(恆失敗之測試只涵蓋首輪);④探測用了非預設設定(retryMain 0、timeout 3000)卻把結果當一般情形;⑤只把單則訊息當失敗單位,漏了「先清佇列後回覆」使回覆失敗時同批全遺失.
- 做法:推演停止/失敗時,假通訊物件與真 WConverhpClient(預設重試)各跑一次;凡經 EventEmitter 派發之規則,補「同一次派發之其他監聽器」與「派發中移除/新增監聽」兩格;標【正常-已測】前逐格核對所引測試之前置狀態;探測若改了預設值,結論要註明並另推預設下之後果;有佇列者一律問「取出後回覆失敗會怎樣」.

### E09 以 bash 內嵌 node -e 寫文字時 Windows 路徑之反斜線被吃(2026-10-13)

- 事實:在 bash 雙引號字串內以 `node --input-type=module -e "..."` 寫入含 `X:\\dir\\…\\test\\…` 之文字,寫出 `X:dir…	est…`(反斜線消失、`\t` 成 TAB);另一次因 `\2026…` 被當八進位跳脫而拋 SyntaxError.
- 做法:含 Windows 路徑、反斜線或大段中文之文字修改,一律用 Write/Edit 工具或寫成 `./tmp/*.mjs` 腳本檔再執行;改完以 `LC_ALL=C.UTF-8 grep -cP "\t"` 掃 TAB,並掃是否有反斜線消失之磁碟機代號串(冒號後直接接字母).

### E10 mocha 之 async 測試開頭同步量計時器數會少 1(2026-10-13,run02)

- 事實:以 `process.getActiveResourcesInfo()` 量 Timeout 數檢查「停止後不殘留計時器」,於 async 測試函式開頭同步量基準,結束時恆多 1;同邏輯之 `node -e` 腳本為 0.mocha 對回傳 Promise 之測試於函式同步段之後才建立逾時計時器.
- 做法:async 測試先 `await delay(5)` 再量基準;同步測試(不回傳 Promise)內基準與斷言同在一段者不受影響.

### E11 `--parallel` 下以固定時窗計算輪數之斷言會偶發失敗(2026-10-13,run02)

- 事實:「timePolling 30、200ms 內至少 2 則 error」於單檔跑恆綠,`npm test`(平行 9 檔)第 4 次跑時只得 1 則.平行負載使計時器延遲.
- 做法:要求「達到 N 輪/收到某事件」者一律以 `test/tools/helpers.mjs` 之 `waitFor(條件, 上限)` 等條件成立;只斷言「沒有發生」者可保留固定時窗(負載只會使其更易成立).改完連跑 `npm test` 數次確認.

### E12 停止後之補發與重建共用同一事件物件(2026-10-13,run02)

- 事實:伺服端 clearBroadcast 之補發(clientLeave、clientChange)以 1ms 脫勾送達;本套件把能力掛在傳入之事件物件上,停止後立即以同一物件重建,新掛之監聽會收到舊實體之補發(`test/unit-server-construct.test.mjs` 初版即因此紅).
- 做法:〔2026-12-30 起不需要〕測試或使用端於停止後重建時,先等補發送達(數 ms)再掛新監聽.
- 現況(2026-12-30,bc1871;規則 R08):補發改於重建之建構子內先送出,停止後可立即重建,原為此而等待之測試已改回不等待.教訓見 E54.

### E13 「停止後行程可立即結束」要在子行程內量,並扣除受測者以外之資源(2026-10-13,主控任務 20261013214634 run01 審計)

- 情境:驗證前端 clearBroadcast 後 Node 行程能否自然結束.
- 事實:在 mocha 行程內量不到(mocha 與其他測試之資源撐住事件迴圈);改以子行程不呼叫 `process.exit`、於 exit 事件記時(同 w-conver-hapi `test/api-clientAbort.test.mjs:909-975`).token 情境量到 585–620ms,全為探測腳本 getToken 自身之 800ms 計時器;scope 情境之約 500ms 為應用端自身之請求——兩者皆非受測對象所持(`tmp/run03-probe-table.md`).
- 做法:子行程量「停止至 exit」;判讀前先列出子行程內所有自建之計時器與請求並扣除;500ms 之斷言門檻只用於子行程內除受測對象外無其他在途工作之情境.

### E14 停止後之殘餘請求要從伺服端看(2026-10-13,同上)

- 事實:前端停止時請求仍在途(getToken 懸置、伺服端 verifyConn 中、退避後伺服端恢復),伺服端於前端停止**之後**才發 clientEnter(幽靈在線,10 秒後 clientLeave);以同一自訂 clientId 於同一通訊物件重建時,舊實體之殘留重試取走新實體之廣播(實測遺失 m33、m34).前端之事件皆已由閘門擋下,只看前端完全看不出來(`tmp/run03-probe-table.md` 之 token、admit、ghost、theft).
- 做法:評估「停止」之完整性時,同時記錄伺服端於前端停止後之 clientEnter 與 error,並跑「停止後於同一通訊物件重建」之情境.

### E15 新增之真 HTTP 測試檔不可與既有檔共用固定埠(2026-10-13,同上)

- 事實:擬議之 api 測試另立一檔、同用 8097,`mocha --parallel` 下與 `test/api-broadcast-polling.test.mjs` 同時起伺服器,2 案 `listen EADDRINUSE :::8097`(`tmp/run03-green-protoA.txt`);以單一 `.test.mjs` 匯入兩段(循序)後連跑 5 次全綠.
- 做法:同一固定埠之真 HTTP 案一律放在同一個 `.test.mjs`;要另立檔就另配固定埠(8000 以上、非隨機、避開主控所禁之區段).
- 2026-12-20 起本套件不用固定埠(見 E35):每案取新空埠,本條之「同檔共用埠」不再需要.

### E16 模擬缺少全域 API 之測試須於 finally 還原(2026-10-13,同上)

- 事實:mocha `--parallel` 之 worker 會循序跑多個檔案,刪除 `globalThis.AbortController` 而未還原,會使同一 worker 其後之檔案於建構時拋 ReferenceError.
- 做法:以 try/finally 還原,或改在子行程內刪除.

### E17 執行環境之支援版本要以相容資料實查,並以整個堆疊交叉(2026-10-13,同上)

- 事實:原以為 Node 14 皆無全域 AbortController;MDN browser-compat-data 8.1.5 載 Node 14.17.0 起即有.瀏覽器側以「能否載入通訊物件之 dist」交叉(w-conver-hapi 之 client dist 含 async generator,Chrome 63 起),缺 AbortController 者只剩 Chrome 63–65.
- 做法:引用支援版本前,自 MDN browser-compat-data(unpkg `@mdn/browser-compat-data/data.json`)取值並註明其版本;判斷受影響之環境時,以堆疊中最高之語法/API 下限交叉,不只看單一 API.
- 更正(2026-12-30,bc1871):上列只比到 AbortController 與 async generator,所載之最低版本偏低.以 AST 走訪兩端入口之全部匯入(含 wsemi),列出所用語法與內建物件後,瀏覽器之下限由下列三項決定:正則之 lookbehind 字面值(wsemi `_diagKit.mjs`,不支援者載入該檔即語法錯誤;Chrome 62、Edge 79、Firefox 78、Safari 與 iOS 16.4)、載入時直接使用之 `globalThis`(Chrome 71、Edge 79、Firefox 65、Safari 12.1)、AbortController(Chrome 66、Safari 12.1).Node 取 wsemi `engines` 之 24.
- 做法:先檢查是否存在才用之內建物件不列入下限;正則之語法要看字面值,`new RegExp(…)` 於執行時才失敗,字面值於載入時即失敗.舊版瀏覽器未實跑,文件寫明版本由語法與內建物件推得.

### E18 「機率性」之探測結果先查相位(2026-10-13,主控任務 20261013214634 run02)

- 事實:theft 探測(停止後於同一通訊物件以同一 clientId 重建)於審計時 3 次中 2 次遺失 1–2 則,實作後以修前副本重跑 4 次皆 0.時間軸顯示:舊實體之重試約於停止後 850ms 到達,新實體於停止後 50ms 重建、每 100ms 輪詢——兩者皆鎖定於停止時刻而幾乎同相位,誰先到伺服端由抖動決定.改為停止後 100ms 重建、每 200ms 輪詢後,修前 3 次皆遺失 6–8 則、定稿 3 次皆 0(`tmp/run04-probe-table.md`).
- 做法:週期性活動與一次性事件皆由同一參考時刻導出時,結果之「機率」可能只是相位巧合;先列出各活動相對參考時刻之時點,把待觀察之事件放進兩次週期之間,再下「機率性」之結論.

### E19 新增測試先斷言前置時,清理要放 finally,紅燈時才不洩漏計時器(2026-10-13,同上)

- 事實:擬議 unit 案於現況(紅燈)時,先行之前置斷言(「輪詢應帶 AbortSignal」)失敗而跳過其後之 `clearBroadcast()`,輪詢計時器殘留,mocha 不結束(只能以 `taskkill /T` 結束並回驗);改為於 finally 停止後紅燈 43–51 秒正常退出.
- 做法:測試中建立之前端/伺服器一律於 finally 停止(停止可重複呼叫);寫完新案先對修前之程式跑一次紅燈,確認 mocha 會自行結束.

### E20 測試內組合套件路徑以 import.meta.resolve,不以目錄層級拼接(2026-10-13,同上)

- 事實:U-4' 原以「測試檔上兩層之 `node_modules/wsemi/...`」拼接路徑交給子行程,複製到 `tmp/run04-redhead/test/`(修前副本)時路徑失效,會以錯誤之理由變紅.改用 `import.meta.resolve('wsemi/src/evem.mjs')` 後,於 repo 與副本皆正確(本套件 eslint 之 babel parser 接受 `import.meta`).
- 做法:測試要把套件模組之位址交給子行程時,以 `import.meta.resolve` 由模組解析取得.

### E21 以 Write 工具產生之檔為 LF,本專案工作樹為 CRLF(2026-10-13,同上)

- 事實:`.editorconfig` 規定 `end_of_line = crlf`,git `core.autocrlf=true`(索引存 LF、工作樹 CRLF);Write 工具寫出 LF,git 於 diff 時提示「LF will be replaced by CRLF」.Edit 工具修改既有檔則保留原換行.
- 做法:以 Write 新建或整檔重寫之檔,寫完以 node 轉為 CRLF(`s.replace(/\r?\n/g, '\r\n')`),再以 `file <檔>` 或 `git ls-files --eol` 回驗,並重跑 lint 與測試.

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

### E35 夾具伺服器取空埠:`WConverhpServer` 之 port 不收 0、不回報實際埠(2026-12-20,bc1409)

- 事實:`WConverhpServer` 之 `opt.port` 只收 1~65535,0 視為無效取預設 8080(`node_modules/w-conver-hapi/src/WConverhpServer.mjs` 之 port 檢核),亦不回報實際監聽埠;固定埠 8080 會撞開發伺服器(使用端回報).子行程、停止後重啟與「無人監聽」之案例須事先知道埠號.
- 做法:`test/tools/helpers.mjs` 之 `getFreePort`(`net` 之 `listen(0)` 取埠後關閉)交給伺服端與前端;每案於 `beforeEach` 取新埠,同一案內之伺服端、前端、子行程、重啟共用之.

### E36 首輪立即輪詢使「靠首輪晚到排序」之測試與使用端邏輯顯形(2026-12-20,bc1409;規則 R15)

- 事實:原首輪於一個 `timePolling` 後才發,下游有測試與行為隱含倚賴該延遲(例:前端建立先於伺服端、或期望值取決於首輪晚於伺服端之資料更新;公開輪詢且以首次放行綁定身分者,token 尚未就緒時首輪即綁成空身分).本套件自身之 `broadcast` 整合測試亦因首輪可能早於伺服端監聽,改為先以 `waitServerReady` 待伺服器可服務.
- 做法:首輪時點之改動,下游盤點除「建立點是否在取得 token 之後」外,另查監聽掛載時點與順序相依(綁定、初始化).

### E37 Node 對負值、NaN 之計時器延遲每行程只警告一次,驗「不印警告」須用全新子行程(2026-12-20,bc1409)

- 事實:`setTimeout(fn, -1)` 在 Node 24 印 `TimeoutNegativeWarning` 且實際延遲 1ms,之後同一行程再給負值不再警告.同一 mocha worker 先前建構過之前端會耗掉它,於本行程掛 `process.on('warning')` 之案對變異 `0 → -1` 仍存活;改於全新子行程建構並完成首輪即擊殺.
- 做法:斷言「不發出執行環境警告」之案一律以子行程跑(見 `test/unit-client-first-poll.test.mjs` 之 `runWarnChild`);0、1、undefined 之延遲 Node 一律正規化為 1ms,屬等價變異.

### E38 觀察回調內停止:盤「回調之後接著做事」之站點,要列全部 `trace(` 而非只看被點名者(2026-12-21,bc1424;規則 R16)

- 事實:`opt.onTrace` 於內部事件當下同步呼叫,使用端可在回調內 `clearBroadcast()`.外部審查只點名 `tick`、`request` 兩處;以 `grep -n "trace(" src/*.mjs` 盤得 20 站(前端 9、派發 8、伺服端 3):經 `genEeEmit` 派發者(result/deliver/report 等)已由「排程時與派發時各判一次停止」之閘門涵蓋,伺服端各站之後無「發出請求或取外部值」之動作;只有 `tick`(之後取 token 並發輪詢)與 `execPolling`(之後呼叫通訊物件之 `execute`)二站缺判斷.兩站之後之動作有外部副作用(呼叫 `getToken`、送出請求),這類站點才須在 trace 之後判停止;單純再發事件者靠派發閘門即足.
- 做法:修正放在 `if (trace)` 內,未給 `onTrace` 時零成本;`tick` 之 `execIng` 於 trace 之前即設為 true(維持不可重入),早退時須自行解除(不變式:`execIng` 為 true 若且唯若有已開始而尚未收尾之輪;停止後不再有下一輪,故解除與否外部不可觀察,以 mutcheck 自訂成對變異證實為等價).`stop.inflight` 語意隨之明定為「有已開始而尚未結算之輪(含尚未發出請求者)」,於 tick/request 回調內停止者為 true.
- 測試:否定斷言(不發出、不呼叫 `getToken`、不再通知)以「事件序列 + `settle()`(setImmediate 加兩次 `setTimeout(0)`)」為閘門,不用固定毫秒等待;對照案(回調內未停止)釘住既有時序.修前紅 12 案(tick、request 各 6)、其餘為釘住既有閘門者(修前即綠,屬回歸守門).

### E39 mutcheck 不變異賦值與 `return` 敘述;`cond-neg` 之懸置以縮範圍重跑擊殺(2026-12-21,bc1424)

- 事實:`tools/mutcheck.mjs` 之預設運算子只涵蓋條件取反(cond-neg)、回傳值改動(ret-change)、引數置未定(arg-undef)等,對 `execIng = false`、獨立之 `return` 不產生變異;故「早退時解除狀態旗標」「早退之 return」類改動須以 `--custom <規格.json>` 補自訂變異(成對:移除、改為相反值),等價者以成對變異皆存活 + 邏輯推演處置.
- 事實:`cond-neg` 使 `cleared` 判斷恆反向時,整個套件之非同步案會懸置而 `timeout`(不算殺);以 `--rerun <輸出夾> --ids <id> --test-files <相關三檔> --test-timeout 30000 --bail` 重跑,使其以新增紅案現形(本輪 0.3~0.4 秒即殺).
- 做法:改碼定稿後先 `--dry` 看變異數與行號,再依上列兩點預備自訂變異與重跑指令.

### E40 時限與鉤子自己之拒絕,要靠結構分辨,不靠讀取拒絕值(2026-12-24,sb1499;規則 R11-8)

- 事實:`pmTimeout(鉤子, ms)` 之 reject 可能來自逾時,也可能來自鉤子自己;鉤子可用任何值拒絕(含形似逾時之 `{ code: 'TIMEOUT' }`、`null`),以 `err.code`、`err.message` 判斷即會誤分,讀取其屬性亦可能拋錯.
- 做法:先把鉤子之結果轉成不會 reject 之值(`.then(成功, 失敗)` 各回 `{ pass, msg, err }`),再交給時限;其後之 `.catch` 只剩逾時一種來源.停止用之 Promise 同樣以競速加入,每次驗證各建一個並於 `finally` 移除——共用一個長壽之 Promise 會在其上逐次累積回呼.

### E41 盤點「遠端能使之增加之狀態」,要連同「順手留存整個輸入」之處(2026-12-24,sb1499;規則 R17)

- 事實:佇列與在線身分之數量容易想到,而原先把整份輪詢輸入交給在線偵測(作為 clientEnter、clientLeave 之 data),使每個在線身分留存之大小由前端決定;只限數量不限內容仍無上限.遮罩清單亦同:筆數有上限(64),單筆長度原無.
- 做法:逐一列出 `new Map`、`new Set`、`alive(`、清單類,各問「幾筆」與「每筆多大」兩題;能只留已檢查之識別者就只留它,不留原輸入.

### E42 假時鐘使離線情境之時點固定,不再靠錯開修剪相位(2026-12-24,sb1499;原 T4)

- 事實:以 `mock.timers` 逐毫秒推進時,wsemi `alive` 每 50ms 偵測、逾 10000ms 判離線,首輪於 t=0 者恆於 10050ms 偵測到、10051ms 收到 clientLeave,落在第 10、11 次修剪之間;修前「佇列晚於 clientLeave 才刪」之缺陷每次皆重現.原以真實時間執行時須先等 500ms 錯開相位,且整檔約 13 秒.
- 做法:測試流程含多個 `await` 者,以「流程寫成 async 函數、外層逐毫秒推進並於每步排空微任務,直到流程結束」之工具驅動(`test/tools/helpers.mjs` 之 `drive`);`setImmediate` 不替換,供排空微任務用.

### E43 測「給錯者取預設」時,同一鍵之提示每行程只發一次,且啟動提示會混入(2026-12-24,sb1499)

- 事實:wsemi `getOptReader` 對同一標籤同一鍵之提示每行程只發一次,前一案已觸發者後一案收不到;伺服端未給 `verifyPolling` 時另有一則啟動提示走 `console.warn`,與 `opt.debug` 之提示混在一起.
- 做法:每案開始前呼叫 `getOptReader.resetWarned()`;驗 `opt.debug` 提示之伺服端各案一律給有效之 `verifyPolling`;以全文與第 2 引數 `{ fn, reason, key }` 比對,不以次數定位.

### E44 「各選項只讀一次」之計次斷言,抓不到漏了入口快照(2026-12-24,sb1499;規則 R04)

- 事實:`getOptReader` 不給 `keys` 時,各鍵仍只讀一次,只是改在取用時才讀;以存取器計次之案照樣全綠,機械變異兩端各存活一項.差別只在建構期間 `opt` 被改寫時才看得出來,而 `opt.debug` 之提示會在建構期間呼叫使用端之 `funLog`.
- 做法:另補一案,於提示回調內把後面才取用之嚴格鍵改成無效值,建構仍須成功.

### E45 非同步之案不以「全行程之計時器數」比前後,停止前之事件清單要先取快照(2026-12-24,sb1499)

- 事實:mocha 於測試函數回傳 Promise 之後才起該案之逾時計時器,故在第一個 `await` 之前量得之 `countTimeout()` 比其後少 1,即使產品沒有殘留也會不等;前一案留下之短暫計時器(如 `pollRaw` 之等待上限 300ms)於期間到期則又使數量減少.
- 做法:整案同步者(建構失敗類)照用 `countTimeout`;跨 `await` 者改用 `trackTimers`,只計自呼叫起所建立而未觸發、未清除之計時器,並先斷言在途時之數(證明量得到)再斷言歸零.
- 同類:`clearBroadcast` 會對在線者補發 `clientLeave`,情境函數若回傳事件陣列之參照而於結尾停止伺服端,補發者會混進結果;須於停止前取複本.

### E46 進出事件經兩層計時器才送達,固定等待會偶發失敗;以注入停頓找出全部同類(2026-12-24,sb1499)

- 事實:`clientEnter` 先經在線偵測之 1ms 計時器,再經本套件派發之 1ms 計時器才送達.「輪詢後 `delay(20)` 即斷言已送達」平時皆綠;事件迴圈停頓逾 20ms 時,第一層與該等待於同一輪到期,等待先於第二層觸發而失敗.連跑數次全綠仍抓不到,於平行重跑時才出現一次.
- 做法:肯定斷言一律等條件成立(`waitFor`,或 `onTrace` 之 `deliver`);固定等待只留給「沒有發生」之斷言.
- 找同類:以 `node --import <預載檔>` 起 mocha,預載檔包住 `setTimeout`,建立 5 至 1500 毫秒之計時器時於 `process.nextTick` 忙等至其到期之後.此法穩定重現該案,其餘 unit 案皆綠.停頓改放 `setImmediate` 者太晚(第一層已先觸發),連已知會失敗之案都抓不到,故須先以已知之案驗過才採信全綠.
- 連帶:偶發案會使變異被誤記為「被殺」.本輪有 1 項前端之變異由只測伺服端之偶發案判殺;核對「判殺之案有無載入被變異之檔」後重跑.

### E47 跨越非同步等待之身分判斷,以既有物件之身分當代次,不另設計數(2026-12-24,sb1499 第二輪;規則 R11-9)

- 事實:驗證在途期間同一 clientId 可能離線後又重新進入,放行時只看「目前是否在線」分不出是不是同一段在線期間;改為「離線即拒」則會誤拒恢復連線之正常前端.佇列本來就在離線時刪除、重新進入時新建,只要同一段在線期間沿用同一個陣列(就地清空而不換新陣列),陣列之身分就是代次.
- 做法:先列出三種不得拒絕之情形(首次進入、離線而無人重新進入、他筆輪詢先放行)與一種須拒絕者,各一案;「換新陣列」「離線即拒」「首次進入亦比對」三種錯法各以變異確認有案轉紅.

### E48 併入他人之測試草稿時改寫了時序,原本要抓之變異就抓不到(2026-12-24,sb1499 第二輪)

- 事實:草稿為「兩筆同時在途,其中一筆先結算,再停止」,併入時寫成「第一筆結算後才發出第二筆」,案名不變、照樣全綠,而「全部驗證共用一個停止訊號」之變異對該案存活;該變異另被他案判殺,只看「已殺」也看不出.
- 做法:併入或改寫測試後,以該案原本對應之變異重跑,並核對判殺之案名就是該案.

### E49 「對方可能漏收」之告知,要以對方帶回之記號逐輪比對,不可只在狀態重建時告知一次(2026-12-25;規則 R18)

- 事實:最初之構想為「佇列重建時於回覆內加註」.此法漏掉兩種情形:伺服端已取走訊息而回覆未送達者,佇列並未重建;加註之那次回覆亦可能遺失,其後不再告知.通訊物件自行重試而成功時,前端連一次失敗都看不到.
- 做法:前端每輪帶回其所知之記號,伺服端以取走前之記號比對,不符即告知,直到帶回正確者為止.空回覆不改變記號,否則空回覆遺失會誤報.測試須各有一案:回覆遺失、告知之回覆亦遺失、空回覆遺失、兩筆在途以相反次序處理.
- 切斷回應之時點以「伺服端之佇列已清空」為條件(`getMessages`),不以時間:廣播當下可能另有一次更早處理完之回應在途,切到它則訊息仍在佇列,重試即取得而沒有遺失,該案會偶發失敗.

### E50 以載入掛鉤代入變異檔時,須確認變異檔真的被載入(2026-12-25)

- 事實:掛鉤之路徑樣式寫錯,變異檔從未載入,各項皆「存活」而沒有任何錯誤訊息.
- 做法:掛鉤於載入時記下檔名,執行器於每項跑完後核對被改之檔皆在其中,不在者警告而不採計.

### E51 轉交底層之觀察事件前,先列出底層於該事件前後各改了什麼,本層之狀態須在轉交前改完(2026-12-28,sb1767;規則 R12)

- 事實:wsemi `alive` 之離線次序為「刪在線資料 → `leave` 觀察事件 → `message` 事件」.本套件只在 `message` 內刪佇列,觀察回調內即見 `hasClient` 為 false 而 `getClients` 仍含該 clientId;於回調內以同一 clientId 輪詢者取得離線前之遺留廣播.
- 事實:改為觀察事件轉交前刪除後,若 `message` 內仍再刪一次,刪到的是回調內重新進入者之新佇列,其後之廣播遺失;而以「離線者不見遺留廣播」為斷言之案照樣通過.
- 做法:有觀察回調時只在轉交前刪,沒有時只在 `message` 內刪(後者沒有轉交之路徑),恰刪一次.測試須含「回調內以同一 clientId 重新輪詢,其後之廣播照常送達」,才驗得出多刪一次.

### E52 lodash `cloneDeep` 對型別陣列逐一走訪索引,位元組訊息之複製成本遠高於序列化(2026-12-28,sb1767;規則 R18-11)

- 事實(Node 26、lodash-es,每則約 10 KB,單次):`cloneDeep` 字串 0.002 ms、一般物件 0.12 ms、`Uint8Array` 1.03 ms;wsemi `cloneData` 依序 0.002、0.12、0.005 ms;通訊層之 `obj2u8arr` 依序 0.04、0.47、0.05 ms.
- 事實:1,000 個在線者各取走 1 則,同一行程內之合計(改前 → 改後,兩輪量測):字串 0.5~0.9 → 1.1~1.3 ms,物件 0.4~0.6 → 160~243 ms,位元組 0.4~1.0 → 1,130~1,430 ms.取走分散於一個輪詢週期內,不是一次阻塞;`broadcast` 本身與沒有訊息之輪詢無明顯變化.
- 事實:`cloneDeep` 對 Node `Buffer` 是否真的複製,取決於載入方式:lodash-es 以外層有無 `exports` 判斷自己是否為 CommonJS,是則改用 `buffer.slice()` 而共用記憶體.本套件之 `src`(ESM)與以 w-package-tools 打包之 UMD 皆為複製(兩者皆以「改動一方後讀另一方」實測;後者因其建置時修補 lodash 之判斷);以他種工具把 `src` 打包成 CommonJS 或 UMD 者未驗.打包後位元組之複製成本相同(每則約 0.9 ms).
- 結果(同日,主控裁示):`src` 四處(廣播、取走、`getMessages`、驗證用之輸入)皆改用 wsemi `cloneData`,上列位元組之成本與打包方式之差別即不存在.
- 做法:驗「各自獨立」須對 `src` 與打包後之產物各驗一次,只驗 `src` 看不出上述差別.
- 做法:量測複製成本須分字串、物件、位元組三種內容,只量一種會低估或高估.量測腳本之輪數先以改後之版本試,改前夠快之輪數在改後可能逾時.

### E53 「停止後沒有事件」之案,前置須斷言該動作確已發生且仍在途(2026-12-28,sb1767)

- 事實:「輪詢在途時停止」之案只斷言停止後無事件,使前端根本不輪詢之改法照樣全綠.
- 做法:否定斷言前先斷言 `execute` 已呼叫恰一次,且停止之當下尚未回覆(於停止前之同一同步段記下結算旗標,不在停止後才讀).
- 同輪另見:以 `every`、`some`、`map` 驗證外部陣列時會跳過空洞,而其後以索引或 lodash `each` 走訪者取得 `undefined`;驗證與取用須以同一方式走訪(R02).

### E54 延後送達之事件掛在共用物件上時,「等一下再重建」不是文件問題而是缺陷(2026-12-30,bc1871;規則 R08)

- 事實:E12 當時把「停止後須等補發送達才重建」當成測試與使用端之作法,而沒有寫入 JSDoc,也沒有改程式;外審以「使用端無從得知須等多久」重新提出.測試裡為避開自身套件之行為而加之等待,就是使用端也會踩到之處.
- 做法:測試須等待才會綠時,先問使用端知不知道要等;不知道者改程式或寫入公開文件,不只寫在經驗檔.
- 做法:延後送達之清單須以事件物件為鍵、跨實體共用(前一實體之內部變數,後一實體取不到),並於呼叫監聽器之前即移出該則;走訪活的 `Map` 而不先取快照,於監聽器內再次送出者才不會重複.
- 事實:「於補發之監聽器內重建」一案驗不出改為走訪快照之寫法(該案之補發由計時器觸發,外層沒有走訪);須另有「先行送出途中,監聽器內又建構」之案.機械變異沒有這種改法,是逐項手寫改回才發現.
- 做法:改動行之機械變異全殺,不代表註解所寫之每個理由都有測試;註解寫了「為什麼這樣寫」者,逐條改成相反之寫法各驗一次.

### E55 新舊對拍之腳本以固定毫秒等事件,改前版與自己都對不上(2026-12-30,bc1871)

- 事實:初版以 `setTimeout` 4 ms 等事件,改前版跑兩次即有 18 處不同;改為等事件筆數到齊(少一則者逾時後留標記)後為 0 處.植入「廣播不複製」時原只驗出 1 處,而該處其實是隨機記號未正規化:腳本改動原值後又還原,等於沒測.
- 做法:採信「0 處不同」之前,先跑「改前對改前」「改後對改後」各一次,並逐一確認每種植入差異之命中案確實是該差異造成.

### E56 上層已繞過之缺陷要移到下層;「每行程只提示一次」之測試有先後(2026-12-30,規則 R19)

- 事實:等候登入期間於同一個 Promise 上逐輪加掛處理,先由上層套件於交給本套件之前繞過.直接使用本套件者仍受影響,且兩層各有一份轉換規則,曾對具 `then` 函數之物件作不同處置.
- 做法:上層繞過下層之缺陷後即立項,把函數移到下層而由上層引用,不留兩份.
- 事實:「可用之值不提示」之斷言排在「不可用之值提示一次」之後,提示已被用掉,把判斷式改壞仍全綠(變異存活 2 項).
- 做法:每行程只發生一次之行為,先驗不該發生者,最後才驗會發生者;並以改壞判斷式確認轉紅.
