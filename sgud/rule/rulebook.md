# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

- 建立:2026-10-13(run01 審計,設計階段);更新:2026-10-13(run02 依主控任務 20261013135951 之 run01 複審裁決實作);2026-10-13 夜(主控任務 20261013214634 之 run02,依該任務之 run01 複審裁決實作 T3:R10、R01 範圍限制、R04、L1、L7、L8);2026-10-23(主控任務 20261023213314 之 broadcast-run01,輪詢身分驗證鉤子:新增 R11、L9–L11,R01–R10 站點行號依此次實作重編);2026-10-24(同任務之 broadcast-run03:新增 R12 離線時先清佇列再發 clientLeave,R01–R11 之 `Sv:` 行號換算見 R12「站點行號說明」).2026-12-24(排程第 1499 項:入口檢測改嚴、遠端能使之增加之狀態設上限;改 R02–R05、R07、R11–R14、R16,新增 R17 與 D1–D6 對照;R01–R12 之 `Sv:`、`Cl:`、`Ge:` 行號全部重取;同日第二輪:R11 新增規則 9〔驗證期間重新進入者拒絕,L13 根除〕,改 R02、R04、R12–R14、R17,新增 L14,第 1、2 節之行號再重取).2026-12-25(廣播可能遺失之告知:新增 R18;前端取得 token 之時限:改 R11,L14 根除;R01、R02、R05–R07、R10–R14、R16、R17 同步,`Sv:`、`Cl:` 行號全部重取).2026-12-28(sb1767,外審發現之修正:改 R02、R04、R12、R13-1、R14-S6、R16、R17-B8、R18-11、L6;`Sv:`、`Cl:` 行號以新舊碼之對映全部換算).2026-12-30(bc1871,外審發現之修正:改 R01、R02、R04、R08、R14-S12,新增 R17-B10、R18-12、L15;`Sv:`、`Ge:` 行號以新舊碼之對映全部換算);同日第二輪(前端送出之 token 與等候:新增 R19,改 R11;`Cl:` 行號全部換算).站點行號為最近一次實作後之工作樹(提交前).矩陣格號見 `tmp/輪詢協定與停止-全盤.md`(M1–M12)與 `tmp/run03-中止在途輪詢-全盤.md`(停止時點 S0–S13 × 輸出 O1–O9).
- 站點判準三種:已套/未套/刻意不套(附理由).簡稱:`Cl`=`src/WServBroadcastClient.mjs`、`Sv`=`src/WServBroadcastServer.mjs`、`Ge`=`src/genEeEmit.mjs`.

## 分冊索引

2026-12-26 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增規則時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、已知限制(L 編號)、待辦、破壞性變更紀錄 | §2 已知限制、§3 待辦、§4 破壞性變更紀錄 |
| `rulebook_dispatch.md` | 派發之單一擁有者、輪詢失敗與首輪、停止、execute 通道、在途請求、離線清佇列、廣播可能已遺失 | R01、R06～R10、R12、R15、R16、R18 |
| `rulebook_boundary.md` | 雙向驗證、字典用 Map、建構先驗後配、計時參數、輪詢之身分驗證、前端送出之 token 與等候、遠端可增之狀態、D1～D6 | R02～R05、R11、R17、R19、〈跨套件規格〈服務端之檢測原則〉D1–D6 對照〉 |
| `rulebook_diag.md` | `opt.onTrace`、診斷輸出、測試對照 | R13、R14、§5 測試對照 |

## 1. 規則

本節各條已分冊,所在之檔見〈分冊索引〉.

## 2. 已知限制(刻意不修或範圍外)

- L1 停止時有輪詢在途而通訊物件不支援 opt.signal(WConverhpClient ≤ 2.1.7、或包裝 execute 而只轉交 3 個參數者):該請求照常完成或重試並發其自身 error,行程待其結束;本套件只丟棄其結果(R01;已載 JSDoc).生產堆疊之通訊物件由 w-serv-hapi 建立,其升至 w-conver-hapi ≥ 2.1.8 後 R10 才在生產堆疊生效.(原載「通訊物件仍重試並發其自身 error,本套件無法中止(execute 無中止介面;裁決 Q8)」,2026-10-13 依 w-conver-hapi 2.1.8 改寫,見 R10.)
- L2 監聽器內停止時,同一次派發之其餘監聽器仍收到(與 DOM 相同,不包裝監聽器;已載 JSDoc).
- L3 傳遞為至多一次:兩次成功輪詢間隔 ≥ 10 秒即被逐出並丟佇列;回覆失敗(含不可序列化之 data)即同批遺失(裁決 Q9、Q10 只做 F-1,已載 JSDoc).不補送,前端由 `missed` 事件得知(R18).
- L4 async 監聽器之 reject 不被攔截(JSDoc 已載).
- L5 輪詢請求懸置時依通訊物件逾時(WConverhpClient 預設每次 5 分鐘、重試 3 次)才失敗.
- L6 契約外輸入:無 catch 之 thenable(同輪先 error 後 open);Node 原生 EventEmitter 於有 error 監聽者時行為同 eventemitter3,無監聽者時經 R01 之 console.error 不再拋 ERR_UNHANDLED_ERROR;通訊物件之 abort 監聽拋錯(Node 行程以 uncaughtException 結束)或每次呼叫所掛之監聽不移除(長壽 signal 上逐輪累積)——R10 之要求,只寫文件;建構途中經通訊物件之 setter 同步呼叫 clearBroadcast(計時器照建且回呼無 `cleared` 守門,家族內不可達);輪詢回應之元素帶存取器,而該存取器拋錯(同輪先 `result` ok 後 error)或呼叫 clearBroadcast 者(2026-12-28,sb1767:經通訊服務反序列化所得者只有一般資料屬性,不會發生).
- L7 停止時伺服端正於驗證(verifyConn)或接收本體中:前端中止使連線關閉,伺服端之通訊物件(WConverhpServer)記一則其自身之 error「receive payload error: closed before receive」(與使用者關閉分頁同;w-conver-hapi 之既定設計,其測試 `node_modules/w-conver-hapi/test/api-abortDuringAdmit.test.mjs:104`);非本套件之事件,JSDoc 不載(裁決 Q4).
- L8 伺服端停止後才到之輪詢(監聽已移除):同一事件物件上無其他 execute 監聽者,由通訊服務立即拒絕(no listener);另有不回應 `[sys:polling]` 之監聽者,懸置至前端每次嘗試之逾時(w-conver-hapi 刻意不代為終結).停止當下已收到者皆有回覆(R07).只文件化於 `Sv:72`(裁決 Q6;不重提 K8).
- L9 鉤子(opt.verifyPolling)之時限(R11-8)對同步執行之鉤子無效:JavaScript 無法中斷執行中之同步函數,其回傳 `true` 者照常放行(JSDoc、README 已載).(原載「鉤子不內建逾時」,2026-12-24 已設時限;鉤子在途時停止者亦改為立即回覆,R07.)
- L10 拒絕不限流:每次被拒絕發一則 error 事件,匿名者可使 error 事件數量等於其輪詢數(量級同通訊層 verifyConn 拒絕之路徑);因滿額而被拒者不逐次發出(R17-B7);限流不在本套件(審計 webdata-inv01 4.8).
- L13(已根除,2026-12-24,R11-9)驗證在途期間 clientId 改由他人綁定:A 之輪詢驗證在途期間 A 離線、`clientLeave` 解除綁定、B 重用同一 clientId 並累積佇列,A 之驗證其後放行者原會取走 B 之佇列,現拒絕.仍由使用端負責者(R11-10):鉤子內歸屬之檢查與綁定之間不得有等待;呼叫鉤子時尚未在線之 clientId,其歸屬只由鉤子之綁定保證.
- L12 提供 verifyPolling 時輪詢之回覆為非同步(鉤子結算後),同一事件物件上於本套件之後註冊、且對 `[sys:polling]` **同步**回應之監聽(例如 w-serv-webdata 資料通道之 `execFun`:無 `__sysToken__` 回 `invalid token`、有 token 而無 `__sysInputArgs__` 回 `invalid input`,見 `w-serv-webdata/src/WServWebdataServerExec.mjs:264-285`)會先結算該請求,輪詢失敗(前端每輪發 error);未提供鉤子時本套件同步先結算,僅註冊順序決定(R09).已由 `test/unit-server-verify-polling.test.mjs`「與其後註冊且對[sys:polling]同步回應之監聽並存時」釘選,JSDoc(`Sv:66`)與 README Upgrade Notes 已載.**改 w-serv-webdata 時須讓其資料通道略過 `[sys:polling]`(不回應)**——本輪不改該套件.
- L14(已根除,2026-12-25,R11 之前端取得 token 之時限)前端 `opt.getToken` 原沒有時限:其回傳之 Promise 永不結算者,該前端不再輪詢且不發 error.現逾時即該輪失敗而下一輪重新呼叫.仍屬限制者:取得 token 期間不發出輪詢,歷時達伺服端之在線逾時者會被判為離線;時限對同步執行者無效.
- L11 未注入 opt.verifyPolling 時任何能通過通訊層者皆可輪詢(預設為放行,啟動時提示一則〔R14-S11〕,JSDoc「身分驗證責任」與 README 已載);前端 opt.getToken 之 token 隨每次輪詢明文送出,傳輸安全由使用端與通訊層負責.
- L15(2026-12-30)廣播之資料須能以 JSON 表示:`undefined` 送達為 `null`,陣列之空洞不保留;複製失敗者 `broadcast` 與 `getMessages` 拋固定訊息之錯誤,不設深度上限之選項(R18-12;JSDoc、README 已載).

## 3. 待辦(日後另案)

- T1 前端「連線→未連線」之反向事件(裁決 Q3:本輪不做,JSDoc 已寫明現行語意「每輪失敗發 `{ msg: '[sys:polling] error', err }`、恢復時再發 open、不另提供斷線事件」).新增時須決定:事件名、停止時是否比照伺服端補發、與 w-conver-hapi 自身 error 之區分.
- T2 既有測試檔內之 delay、poll 等與 `test/tools/helpers.mjs` 重複,可收斂.
- T3(已完成,2026-10-13 主控任務 20261013214634 之 run02)停止時中止在途之輪詢請求(採用 w-conver-hapi 2.1.8 之 `opt.signal`;w-conver-hapi 之 `建議w-serv-broadcast調整.md`):見 R10、R01 範圍限制、R04、L1、L6、L7、L8.審計回應(`run01-審計回應.md`)與裁決(`run01-複審.md`)存於主控任務 20261013214634 之任務資料夾、全盤 `tmp/run03-中止在途輪詢-全盤.md`.

- T4 各檔輪詢上限型 `waitFor`(`unit-client-*`、`unit-server-verify-polling` 等,多為有次數上限之條件等待)可逐步改等 `onTrace` 事件.(`test/unit-server-leave-queue.test.mjs` 之真實時間情境已於 2026-12-24 改假時鐘.)

## 4. 破壞性變更紀錄

- (run02 實作,已發布 1.1.8,提交 `c298f91`)不合協定之輪詢回應不再發 openOnce/open,改每輪 error;停止後不再收到本套件之事件(含已排定與在途結果;伺服端補發以已送達 clientEnter 為準);非字串 clientId 之輪詢被拒;伺服端傳入缺 on/off、前端傳入缺 on 之物件於建構時拋錯;timePolling 為 0 時取預設 2000、超過上限者夾至上限;本套件自發之 error 無監聽者時改 console.error;broadcast 以呼叫當下之值廣播.
- (broadcast-run01,主控任務 20261023213314,待發布,版號由主控決定;相容)新增伺服端 `opt.verifyPolling`、前端 `opt.getToken` 兩個選項(皆可省略;省略時行為與 1.1.10 相同,惟輸入含 `__sysToken__` 者見下 broadcast-run02 條).注入 verifyPolling 後:①鉤子回非 true 者(例如未帶/帶錯 token,由鉤子決定)之輪詢被拒(`[sys:polling] permission denied`),前端每輪發 error、不 open;②鉤子要求 token 時需前端同時提供 getToken(部署順序:先升伺服端並注入、再升前端;舊前端被拒至重新整理);③clientEnter/clientLeave 之 data 不含 `__sysToken__`;④給了非函數之 verifyPolling/getToken 於建構時拋錯.內部新增 `src/pollingTokenKey.mjs`.
- (broadcast-run02,主控任務 20261023213314,待發布,與 run01 同批;主控 2026-10-24 裁定)**未提供 verifyPolling 時亦剝除輪詢輸入中的 `__sysToken__`**(取代 run01「僅注入時剝」):輸入含自有鍵 `__sysToken__` 者,clientEnter、clientLeave、getClients 之 data 為去鍵副本,呼叫端原物件不動;不含該鍵者行為與修前完全相同(原物件交付、同步回應).可見差異只限含該鍵之輸入,而該鍵只有設了 `getToken` 之新版前端才會送出(自有套件庫內使用端 w-serv-webdata 目前未送).
- (broadcast-run03,主控任務 20261023213314,待發布,版號由主控決定;相容)**離線時先清除該 clientId 之佇列,才發出 clientLeave/clientChange**(R12):修前佇列由 1 秒修剪計時器於離線後最多 1 秒才刪,期間以同一 clientId 輪詢者(例如在 clientLeave 內解除 clientId 與身分綁定後、他人重新綁定同一 clientId)會取得離線者遺留之廣播.可見差異只有:clientLeave 發出時 `getMessages()` 已無該鍵;離線後、重新輪詢前之 `broadcast` 不再進入該 clientId 之舊佇列;其後以同一 clientId 輪詢者得新空佇列.事件名、順序(clientLeave 先於 clientChange)、payload 與在線偵測(10 秒)皆不變.
- (broadcast 第 158 項,主控任務 20261031101856,待發布,版號由主控決定;**破壞性:輸出格式**)**本套件不再以 console 輸出錯誤值**(R14):修前無 error 監聽者時 `console.error('[w-serv-broadcast] <msg>', err)` 輸出原 `err`,wsemi `evEmit` 另輸出 `[wsemi w-serv-broadcast] listener of '<事件>' threw:` 加所拋之原值(監聽器拋錯且無 error 監聽者、error 監聽器自身拋錯、通報時 error 監聽器再拋錯);修後只輸出 `[w-serv-broadcast] <msg>`(監聽器拋錯為 `listener of event[<事件>] error`,error 監聽器亦同)加安全摘要 `{ src, name?, errType, errCode? }`;`opt.logDetail:true` 或 `opt.funLog` 取遮罩後之細節.剖析舊輸出文字者須更新.新增兩端 `opt.logDetail`(非布林拋錯)、`opt.funLog`(非函數拋錯);error 事件內容 `{ msg, err }`、事件順序、停止語意不變;觀察回調新增 `report`(`src:'listener'`,`name:'error'`,`via:'console'`,error 監聽器拋錯時)與 `report`(`src:'error'`,`msg:'internal error'`,`via:'console'`,派發函數內部失敗).`wsemi` 依賴範圍升至 `^1.9.33`(`getDiag`).
- (2026-12-20 bc1409,Gitea #369,待發布,版號由主控決定;**可見行為改變,API 相容**)**前端建構後立即輪詢一次**(R15):修前第一次 `[sys:polling]` 於建構後一個 `timePolling`(預設 2 秒)才發出;修後於建構子回傳後立即發出,其後週期不變.可見差異:`openOnce`/`open`、伺服端 `clientEnter` 早約一個週期;監聽須於 `new` 之後同步掛上;有 `getToken` 者,同步回傳字串者首輪即帶該 token,回傳 Promise(如 async 函數)者首輪等其 resolve 後才發出(取得期間不發出輪詢),只有同步回傳非字串者(如 token 尚未備妥而回傳 undefined)首輪才帶空字串(要求 token 之伺服端拒絕一次、前端多一則 `error`;公開輪詢且以首次放行綁定身分之使用端另須注意空身分綁定;此句於 2026-12-21 bc1424 由「須於建構時即可取得」更正,行為未變);伺服端尚未監聽時首輪連線失敗,由通訊物件重試.
- (2026-12-21 bc1424,外部審查,待發布,版號由主控決定;**可見行為改變,僅及於在 `onTrace` 之 `tick`/`request` 回調內停止者,API 相容**)**前端於 `onTrace` 之 `tick` 或 `request` 回調內呼叫 `clearBroadcast()` 者,該輪不再發出**(R16):修前該輪仍發出(給了 `getToken` 者仍呼叫 `getToken`、仍呼叫通訊物件之 `execute`、停止後仍通知 `request`);修後不呼叫 `getToken`(tick 回調內停止)、不呼叫 `execute`、不再通知 `request`/`result`,`stop` 之 `inflight` 為 true(本輪已開始而尚未結算).未給 `onTrace`、或回調內未停止者,輪詢時序、事件順序與內容與修前完全相同.另更正文件:`opt.getToken` JSDoc 與 README 〈Upgrade Notes〉原稱「token 須於建構時即可取得,否則首輪帶空字串」,實作為同步回傳非字串者才帶空字串、回傳 Promise 者首輪等其 resolve 後才發出(行為未變,只改敘述);README 之 `request` 事件 `token` 欄位明載為布林(是否帶 token,不含 token 值).
- (主控任務 20261013214634 之 run02 實作,待發布,預期 1.1.9)前端:①建構時要求執行環境內建 AbortController,缺者拋 `AbortController is not available`(Node 14.17 以前、Chrome 65 以前等;裁決 Q1);②輪詢之 execute 多帶第 4 參數 `{ signal }`——自訂通訊物件之第 4 參數另有語意者受影響,包裝 execute 者須原樣轉交;③clearBroadcast 中止在途之輪詢請求——通訊物件支援 opt.signal 時,停止後不再有該請求之重試、error、重試訊息與 getToken 呼叫,伺服端於驗證中被中斷時記一則其自身之 error(L7).API 不變.版號由主控決定.
- (2026-12-24,排程第 1499 項,晚於 1.1.89,版號由主控決定;**破壞性**)①clientEnter、clientLeave、getClients 之 data 恆為 `{ clientId }`(原為剝除 token 後之輪詢輸入,R11-4);②`opt` 須為一般物件,否則建構時拋 `invalid opt: must be a readable object`;③`logDetail`、`funLog` 給錯者不再拋錯,改取預設,`opt.debug: true` 時提示(R14-2);④`verifyPolling`、`getToken` 給錯之訊息由 `opt.<鍵> is not a function` 改為 `invalid opt.<鍵>: must be a function`;⑤`emit` 非函數、`emit`/`on`/`off`/`execute`/`verifyPolling`/`getToken` 為 async generator 函數者於建構時拋錯(R04);⑥`verifyPolling` 預設 10 秒未結算即拒絕(`checkTimeoutMs`,R11-8);⑦clientId 限 1 至 128 字、token 限 16384 字、同時在線預設至多 10000(`maxClients`)(R02、R17);⑧停止時驗證在途之輪詢回 `[sys:polling] stopped`,不再沒有回覆(R07);⑨未給 `verifyPolling` 時啟動輸出一則警告,行為仍為放行(R14-S11);⑩通訊物件自訂之 clientId 超過 128 字者,前端改用隨機值(`opt.debug: true` 時提示,R02);⑪同一次 execute 派發中由先註冊之監聽停止者改得 `[sys:polling] stopped`,不再沒有回覆(R07);⑫鉤子回 `true` 之輪詢仍可能沒有 clientEnter 與 clientLeave(逾時、滿額、停止、驗證期間該 clientId 已離線並重新進入;R11-9、R11-10).新增選項 `opt.debug`(兩端)、`opt.checkTimeoutMs`、`opt.maxClients`(伺服端).
- (2026-12-25,晚於 1.1.90,版號由主控決定;**可見行為改變**)①輪詢輸入多一鍵 `mark`(字串):無 `getToken` 者為 `{ clientId, mark }`,注入 `verifyPolling` 者與包裝 `execute` 者皆會看到,逐一核對整個輸入或只收已知鍵者受影響(R18);②前端取得 token 逾 `opt.tokenTimeoutMs`(預設 10 秒)未結算者該輪失敗並發 `error`,下一輪重新呼叫;原為不再輪詢且無通知(R11,L14);③前端新增 `missed` 事件、伺服端新增 `hasClient`:通訊物件自身已有同名之事件或屬性者受影響.新舊版混用者照常收廣播而無 `missed`.新增選項 `opt.tokenTimeoutMs`(前端).
- (2026-12-28,sb1767,晚於 1.1.93,版號由主控決定;**可見行為改變**)①輪詢交出之訊息為副本(R18-11):只有在伺服端行程內經 `execute` 事件自行輪詢而倚賴共用物件者受影響,經通訊服務者內容不變,取走訊息之伺服端成本增加;②方法全在原型上而沒有自有可列舉鍵之通訊物件為有效(R04):原為伺服端改用不連線者、前端拋 `instWConverClient is not an effective object`;③通訊物件之 `clientId` 讀取即拋錯者不再中斷前端建構,視為未給(R02);④改用事件物件之提示移到選項檢測之後,選項給錯者不再輸出(R14-S6);⑤`opt.onTrace` 之 `leave` 回調內,離線者之佇列已刪除(R12);⑥前端於通訊物件之 `execute` 內停止而後同步拋錯或未回傳 Promise 者,不再於 `stop` 之後通知 `result`(R16-C8);⑦含空洞之回應該輪只通知一次 `result`(`invalid`),`err` 為回應原值(R02).匯出之名稱、選項與協定不變.
- (2026-12-30,bc1871,晚於 1.1.94,版號由主控決定;**可見行為改變**)①同一事件物件停止後立即重建者,前一實體尚未送達之 `clientLeave`、`clientChange` 於建構子內先同步送出(R08):重建後才掛上之監聽不再收到;重建前已掛者照常收到,時點由約 1 ms 後提前到建構子返回之前,此時接收新實體之變數尚未賦值;②`broadcast()`、`getMessages()` 複製失敗者改拋固定訊息 `invalid data: must be a value that can be copied` 之 `Error`,原錯誤在 `cause`(R18-12):原為直接拋原錯誤,以錯誤類別或訊息判斷者改看 `err.cause`.匯出之名稱、選項與協定不變.
- (2026-12-30,晚於 1.1.95;**可見行為改變**)前端 `getToken`(R19):①有限數字以其文字送出,原為空字串;②讀取 `then` 即拋錯之物件視為沒有 token 而送空字串,原為該輪失敗並發 `error`;③`opt.debug: true` 時不可送出之值提示一次.
- (2027-01-01,so2061,晚於 1.1.96;**可見行為改變,只及於同一行程內直接給 `execute` 事件帶 getter 之物件者**)複製或讀取輪詢輸入期間伺服端被停止者,該次輪詢以 `[sys:polling] stopped` 拒絕,不呼叫鉤子、不建立狀態(R07);原為照常回覆,其後拋錯者為 `[sys:polling] error`.
- (2027-01-01,晚於 1.1.97;**可見行為改變**)同步 generator 函數(`function*`)視同非函數(隨相依 wsemi 1.9.136 之 `isCallbackFun`):`verifyPolling` 為此者原可建構而每次輪詢皆拒絕,現於建構時拋錯;`getToken` 與通訊物件之方法同.
