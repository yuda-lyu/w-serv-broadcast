# 規則帳本:派發、停止、輪詢與佇列

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### R01 派發之單一擁有者與停止閘門

- 規則:本套件之事件一律經 `Ge` 派發(脫勾 1ms、監聽器拋錯隔離、error 為 `{msg,err}`);停止後(含停止前已排定、停止時在途之輪詢結果)不再派發本套件之事件,於派發當下判斷;唯伺服端停止時之補發(clientLeave/clientChange)走 `eeEmit.final`,同一事件物件重建時由 `flushFinals` 提前同步送出(R08);停止後之監聽器拋錯通報(含補發事件之監聽器)一律改為診斷輸出(原 console.error,2026-10-31 起經 wsemi `getDiag`,預設只輸出標籤與安全摘要,見 R14);本套件自發之 error 於派發當下無 error 監聽者時同.
- 盤點:`grep -n "eeEmit(\|eeEmit.final(\|eeEmit.withToken(\|ev.emit(" src/*.mjs`
- 站點:經 eeEmit——`Cl:206`(error,唯一出口,failPolling 內)、`:347` openOnce、`:352` open、`:358` missed(R18)、`:365` broadcast;`Sv:202` clientEnter、`:211` clientLeave、`:213` clientChange、`:285` error(滿額之彙總,R17)、`:333` error(failPoll)、`:411` error(拒絕,R11)、`:419` error(驗證期間已重新進入,R11)、`:442` error(放行後回覆再失敗之保底,R11);補發 `Sv:512`、`:513`(final);原生 emit 只在 `Ge:98`、`:141`(唯一擁有者).停止判斷:`Ge:88`、`:118`、`:181`;前端在途結果早退 `Cl:324`、`:374`(含中止所致之拒絕,R10)、`Cl:276`(getToken 期間停止,R11)、`Cl:259`、`:310`(觀察回調內停止,R16);伺服端 `Sv:347`(已停止者,R07)、`:404`、`:435`(驗證結算後,R11).全部已套.(2026-12-25 後之行號.)
- 範圍限制(刻意):通訊物件自身之事件不在本規則內(其他呼叫之 error 於停止後照常);本套件輪詢之請求、重試與其 error 由 R10 中止(通訊物件須支援 opt.signal,不支援者見 L1);呼叫當下那次派發之其餘監聽器仍會收到(含於通訊物件之 error 監聽器內停止者;與 DOM 相同,不包裝監聽器).(原載「通訊物件自身之事件與重試不在本規則內(裁決 Q8)」,2026-10-13 依 w-conver-hapi 2.1.8 之 opt.signal 改寫.)
- 生態約定與刻意不套(使用者裁示,2026-10-13 審計後;2026-11-22 自自動記憶提取):共用 w-conver-hapi 事件物件上之 `'error'` 事件,生態內約定形狀為純物件 `{ msg, err }`——`msg` 為人可讀字串(沿用舊字串文字),`err` 為原錯誤或造成錯誤之值(無則 null),可帶額外脈絡欄位;不用 Error 實例(其 `String()` 與 `instanceof` 之優勢使用端皆未用,且會連帶改 w-sync-webdata).wsemi 監聽器拋錯通報之形狀 `{ fun, name, msg, args }` 其 `msg` 為所拋之 Error,故須轉為 `{ msg: 'listener of event[<name>] error', err }`(本套件於 `src/genEeEmit.mjs` 之 `reportListener`).起因:修前同一事件物件並存四種形狀(字串、`{msg,err}`、原值、wsemi 通報),使用端多只 `console.log(err)` 或轉送,故無正式程式因而壞.現況:只有 w-sync-webdata 與本套件採 `{ msg, err }`(2026-11-22 核對:w-conver-hapi 之 `WConverhpClient.mjs`、`WConverhpServer.mjs` 仍發字串).**刻意不套**:推廣至 w-conver-hapi、w-serv-webdata、w-serv-hapi,及把監聽器通報之轉換收進 wsemi 單一 helper——使用者裁示暫緩,日後由 agent 跨全部套件統一設計;未經要求不再提議,`genEeEmit` 維持現狀(本條與 R14 之診斷輸出為兩事).
- 測試:`test/unit-client-clear.test.mjs`、`test/unit-server-clear.test.mjs`(新增各案)、`test/unit-listener-error.test.mjs`(拋錯隔離、Q2)、`test/api-broadcast-polling.test.mjs`(在途停止).

### R06 輪詢失敗之單一出口

- 規則:前端「connIng=false 並發 `{ msg:'[sys:polling] error', err }`」只寫一處(failPolling),reject、同步拋錯、回應不合協定三處共用.
- 盤點:`grep -n "connIng = false\|failPolling" src/WServBroadcastClient.mjs`
- 站點:定義 `Cl:204-207`;呼叫 `:333`、`:381`、`:394`(已套;`:394` 為同步拋錯,已停止者不呼叫,R16-C8;R11 之 getToken 拋錯/reject/逾時亦經 `:381`).
- 測試:`test/unit-client-response.test.mjs`(「曾連線後各類失敗」案).

### R07 停止為終態且冪等

- 規則:clearBroadcast 可重複呼叫、可於監聽器內呼叫;伺服端停止後不處理輪詢,停止當下已收到者皆有回覆——驗證在途者立即以 `[sys:polling] stopped` 拒絕(不等鉤子,時限計時器一併清除),於同一次 execute 派發中、比本套件早註冊之監聽內停止者亦同,複製或讀取輪詢輸入期間停止者(輸入為同一行程內直接給之物件,其 getter 內停止)亦同,不論其後正常返回、得無效值或拋錯,且不呼叫鉤子、不建立狀態;停止後才到者因監聽已移除而不由本套件回應(L8).broadcast 無作用、getClients 回 `[]`、hasClient 回 `false`、getMessages 回 `{}`;補發以「已送達使用端之 clientEnter 且尚未送達 clientLeave」為準,data 恆為 `{ clientId }`.
- 盤點:`grep -n "clearBroadcast\|if (cleared)" src/*.mjs`;伺服端讀取輪詢輸入之欄位一律經 `readInp`(讀後即判是否已停止):`grep -n "get(inp\|readInp(" src/WServBroadcastServer.mjs` 預期 4 筆(`get(inp` 只在 `readInp` 內 1 筆,呼叫 3 筆:clientId、token、記號).
- 站點(2027-01-01 增 `Sv` 之 `readInp` 與 `onExecute` 末之 `catch`,其後行號以 `grep -n` 重定位):前端 `Cl:175-197`(冪等 `:176-178`、首輪計時器 `:180`〔R15〕、中止 `:186`、結束取得 token 之等待 `:189-191`〔R11〕);伺服端 `Sv:347-350`(onExecute)、`:404-407`(驗證結算後)、`:458`(broadcast)、`:481-522`(clearBroadcast;結束在途驗證 `:499-501`)、`:168` 與 `:174-181`(delivered 與 onDeliver)(皆已套).
- 測試:`test/unit-server-clear.test.mjs`、`test/unit-client-clear.test.mjs`.

### R08 同一事件物件只建構一個

- 規則:同一事件物件只能建立一個前端/伺服端實體,重建前須先 clearBroadcast,其後可立即重建,不必等待.
- 規則(伺服端重建,2026-12-30,bc1871):停止時之補發脫勾 1ms,停止後立即重建者,其尚未送達之補發須於建構子內先同步送出,之後才掛載新實體(指派屬性、註冊監聽、起計時器).
  1. 重建後才掛上之監聽收不到前一實體之事件;重建前已掛者照常收到,內容、次序與次數不變(每則恰一次),監聽內所見為前一實體已停止之狀態.
  2. 尚未送達之補發以事件物件為鍵記於 `Ge` 之 `finals`(`WeakMap`,不使事件物件留存),跨實體共用;各則於呼叫監聽器**之前**即移出清單,且先行送出時走訪活的清單、不先取快照,故於補發之監聽器內再重建者(含先行送出途中,監聽器內又建構者)只送出其餘者,不重複亦不遺漏.
  3. 送出置於全部選項檢測之後:選項給錯而建構拋錯者不送出,照原時點送達.
  4. 送出走原排定之同一函數,監聽器拋錯照 R01 隔離,由前一實體之診斷輸出與 `opt.onTrace` 通報,不中斷建構.
- 盤點:`grep -n "flushFinals\|finals\.\(get\|set\)\|sends\.\(set\|delete\)" src/*.mjs`(命中 12 列:程式碼 7、匯入 1、匯出 1、註解 3).
- 站點:兩端 JSDoc `@param`(已套,文件化);送出 `Ge:15-20`(`flushFinals`)、登記 `Ge:204-215`(`eeEmit.final`)、呼叫 `Sv:525`(已套).同形站點:受閘門之派發(`Ge` 之 `send`)於停止後即被丟棄,不會跨到重建後;前端停止時沒有補發(T1),不適用.
- 刻意不套:防止未停止即再建構之防護碼(裁決 Q7:屬誤用;與 w-sync-webdata 同作法只寫文件).
- 測試:`test/unit-server-rebuild.test.mjs`、`test/unit-server-construct.test.mjs`(「停止後以同一事件物件重新建構可正常運作」,不等待即重建).

### R09 共用 execute 通道之責任

- 規則:本套件之 execute 監聽只處理 `[sys:polling]`,其他函數名由應用端註冊監聽回應;本套件之監聽須先於「對所有函數名皆回應」之監聽註冊.
- 站點:`Sv:342-344`(只處理 `[sys:polling]`,已套);JSDoc(已套).
- 刻意不套:只有本套件一個監聽時以錯誤拒絕其他函數名(K8,裁決 Q1:以 listenerCount 推測是否唯一監聽為脆弱之推測式判斷).
- 補充(2026-10-23,R11/L12):提供 verifyPolling 後本套件之回覆為非同步,「本套件之監聽須先於全回應者註冊」不再足夠——後註冊且同步回應 `[sys:polling]` 之監聽仍會先結算;該類監聽須自行略過 `[sys:polling]`.
- 測試:`test/unit-server-polling-input.test.mjs`(「其他函數名不回應」鎖定).

### R10 停止中止本層之在途請求(前端)

- 規則:每個前端實體於建構時建立一個 AbortController(唯一擁有者),只交給本套件之輪詢——`execute('[sys:polling]', { clientId, mark }, cbProgress, { signal })`(有 `getToken` 者另帶 `__sysToken__`,R11;`mark` 見 R18)為唯一交出點;clearBroadcast 先 `cleared = true` 再 `abort()`(中止之拒絕以微任務送達,由 `cleared` 早退,不派發、不輸出);在途結果之早退保留(不支援 opt.signal 之通訊物件、停止前已 settle 者仍落此,R01).中止只及本實體之輪詢:同一通訊物件上之其他呼叫、停止後於同一通訊物件重建之新實體不受影響.
- 承諾(JSDoc `Cl:43`,裁決 Q3):通訊物件支援 execute 之 opt.signal 者(WConverhpClient ≥ 2.1.8),停止後該請求不再重試、不再發出其 error 與重試訊息、不再呼叫 getToken;本套件除已排定之派發計時器(1ms 內觸發而不派發)外不再持有計時器與在途之請求(行程可立即結束).不支援者見 L1.
- 對通訊物件與執行環境之要求(JSDoc `Cl:34`;裁決 Q8 以文件規範,不改每輪一個控制器):包裝 execute 者須原樣轉交第 4 參數;通訊物件須於每次呼叫結束移除其掛於 signal 之監聽,且該監聽不得拋錯(Node 之 EventTarget 以 uncaughtException 回報);執行環境須內建 AbortController(R04).
- 盤點:`grep -n "AbortController\|signal\|abort()" src/WServBroadcastClient.mjs`
- 站點:建構檢查 `Cl:94-96`(R04);唯一擁有者之建立 `Cl:154`;唯一交出點 `Cl:263`(execPolling;R11 之 getToken 路徑亦經此);中止 `Cl:186`(於 `cleared = true` `:179` 之後);在途結果早退 `:324`、`:374`(保留,R01);JSDoc `Cl:34`(對通訊物件與執行環境之要求)、`Cl:43`(停止承諾).全部已套.
- 刻意不套:每輪一個 AbortController(方案 B,裁決 Q8:不移除監聽之自訂通訊物件屬契約外);特性偵測而無 AbortController 者退回現況(方案 C,裁決 Q1:族內唯一使用者 w-serv-webdata 亦要求 AbortController,退路走不到).
- 測試:`test/unit-client-abort.test.mjs`(U-1 交出 signal、U-2 停止當下中止且拒絕不派發、U-3 重建之新實體獨立)、`test/unit-client-abort-noac.test.mjs`(U-4' 缺 AbortController 時建構拋錯且不殘留計時器)、`test/api-broadcast-polling.test.mjs` 之 describe「api client stop」(A-1 退避中、A-2 在途、A-3 重入、A-4 閒置、A-5 應用端自身之請求不受影響、A-6 伺服端恢復後不見已停止之前端、A-7 對照組(不支援 opt.signal)、A-8 getToken 懸置中),子行程工具 `test/tools/childClientStop.mjs`.

### R12 離線時先清除該 clientId 之佇列,才發出 clientLeave/clientChange(2026-10-24 broadcast-run03)

- 起因:w-serv-webdata 於 `clientLeave` 解除 clientId 與身分之綁定;修前離線(在線逾時)時 `clientLeave` 先發出、佇列由 1 秒修剪計時器於最多 1 秒後才刪,期間他人以同一 clientId 重新綁定並輪詢即取得離線者遺留之廣播(`broadcast` 於離線後、修剪前亦仍推入該佇列).
- 規則:凡使 clientId 離開之路徑,**先**刪除該 clientId 之佇列與訊息,**後**發出 `clientLeave`/`clientChange`;故 `clientLeave` 發出時離線前之廣播已不在任何佇列(`getMessages()` 無該離線前之佇列),其後(含於 `clientLeave` 監聽內)以同一 clientId 輪詢者由 `poll()` 建立新的空佇列,離線後、重新輪詢前之 `broadcast` 亦不進入舊佇列.離線前未取走之廣播即丟棄(至多一次,L3 不變).**精確保證的是「離線偵測當下」而非「clientLeave 派發當下」**:事件經 `Ge` 脫勾約 1ms 派發,若同一 clientId 於此 1ms 內已重新輪詢,`getMessages()` 所見為該次重新進入之新佇列(僅含離線後之廣播);JSDoc 與 README 已載(外審 sol#1 後修正措辭;此時 `hasClient(clientId)` 已為 `true`,據以解除綁定者須先確認,R11-10).1 秒修剪計時器保留為保底(計時器數量與停止語意不變).
- 離開路徑全集(盤點:`grep -n "eeEmit('clientLeave'\|eeEmit.final('clientLeave'\|broadcastMessages" src/*.mjs`):①在線逾時——`ea` 之 `leave` 訊息,`Sv:209` 先 `broadcastMessages.delete(key)`(給了 `opt.onTrace` 者改於 `:191`,即通知觀察回調之前刪除,且只刪這一次,見下〈觀察回調內〉),`:211` 才 `eeEmit('clientLeave')`、`:213` `eeEmit('clientChange')`(已套);②停止補發——`clearBroadcast` 內 `Sv:504` 先 `broadcastMessages = new Map()`,`:512`、`:513` 才 `eeEmit.final`(已套);③前端停止/關閉分頁——伺服端無訊號,歸①;④同一 clientId 離線後再輪詢——視為新進入(`poll()` 建新佇列、`ea.trigger` 再發 clientEnter),不屬離開路徑;⑤`verifyPolling` 在途時離線——其間無人重新進入者,放行後之 `poll()` 於放行時才取用佇列,同④(得新空佇列;已由測試「驗證在途跨離線」釘選);其間已重新進入者拒絕(R11-9).前端無離開事件(T1).停止補發之 `clientLeave` 發出時佇列同樣已清空,但停止為終態,不適用「其後輪詢得新空佇列」(外審 sol#5 後修正文件措辭).
- 順序之可觀察性:本套件事件經 `Ge` 以 1ms timer 脫勾派發,故「同步段內先刪後 `eeEmit`」與「同步段內先 `eeEmit` 後刪」不可區分(等價變異,測試不抓);**可抓的是**「刪除晚於派發」(修前行為、延後 timer 刪除).程式採「先刪後 `eeEmit`」使順序不依賴脫勾時間.
- 觀察回調內(2026-12-28,sb1767):`opt.onTrace` 於狀態改完之後才呼叫.wsemi `alive` 之 `leave` 觀察事件早於其 `message` 事件,而在線資料於兩者之前已刪;佇列若只在 `message` 內刪除,回調內所見之 `hasClient`、`getMessages` 與 `getClients` 不一致,於回調內以同一 clientId 輪詢者並會取走離線者之佇列.故轉交 `leave` 之前先刪除佇列;`message` 內**不得再刪**,否則會刪到回調內重新進入者之新佇列(`getClients` 有而 `hasClient` 無,其後之廣播不進任何佇列).未給 `onTrace` 者不為此增加任何呼叫.其餘觀察事件(enter、tick、stop、prune、emit、deliver、report)皆已在狀態改完之後.
- 不涵蓋:clientId 之歸屬檢查(由 `verifyPolling` 負責,R11-⑤);離線期間使用端自行持有之資料.
- 站點行號說明:R01–R12 之行號於 2026-12-24 全部重取,其後以 `grep -n` 重定位為準.
- 測試(2026-12-28 增):同檔另有 describe「opt.onTrace之回調內」3 案(各事件之回調內 `getMessages`、`hasClient`、`getClients` 所見一致;`leave` 回調內以同一 clientId 輪詢者得新的空佇列且不被後續處理刪除,其後之廣播照常送達;以另一 clientId 輪詢者不受離線者占用名額),共 18 案;修前紅 3 案.未給 `onTrace` 者由原 15 案涵蓋.
- 測試:`test/unit-server-leave-queue.test.mjs`(15 案:在線逾時離線〔2026-12-24 起為假時鐘;未注入/注入 verifyPolling 各 6 案:離線者與持續輪詢者、clientLeave 監聽內探測+輪詢、監聽返回後(setImmediate)探測+輪詢、離線後 100ms 廣播再輪詢(d:離線後、重新輪詢前之廣播不進舊佇列)、離線後重新輪詢之新佇列與廣播、持續輪詢者依序收全部廣播〕12;注入組另 1 案:驗證在途跨離線(e);clientLeave 派發前已重新輪詢者之 `getClients()` 與 `hasClient()` 1〔假時鐘〕;停止補發 1;停止案以 waitFor 等 clientEnter/補發,不用固定 delay).假時鐘下離線恆於首輪後 10050ms 偵測到,落在第 10、11 次修剪之間,修前行為必然重現,故不再需要錯開修剪相位之等待(原以真實時間執行時,首輪前延後 500ms 才穩定重現).變異驗證 6 點(對當時之 14 案):M1 不刪(=修前)連 3 次皆 7 條紅(a、c、d 各 2 組 + e)、M2 延後 20ms 刪 7 條紅、M4 清全部 4 條紅、M6 停止路徑延後清 1 條紅,皆被抓到;M3 同步段內事件後刪、M5 停止路徑清空移回原位為等價變異,存活如預期(14/14 綠);現行碼新測試連跑 2 次 14/14,全套連跑 3 次皆 145 passing;證據見 broadcast-run03 報告.

### R15 前端建構後立即輪詢一次,其後照週期(2026-12-20 bc1409,Gitea #369)

- 緣由:原只以 `setInterval` 起輪詢,第一次輪詢須等滿一個 `timePolling`(預設 2000ms),`openOnce` 與使用端其後之初始化(取得函數清單、資料同步)固定延後一個週期,使用端無可避開之選項.同類先例:w-serv-hapi 之 `WServHapiClient` 等候 token 之首次檢查亦以 `setTimeout(…, 0)` 於建構後立即進行.
- 規則:
  1. 建構子回傳後之計時器階段(`setTimeout(tick, 0)`)立即輪詢一次,其後依 `timePolling` 之週期(由建構起算,即 `0, T, 2T, …`);預設行為,不設選項.
  2. 首輪與週期共用同一輪詢函數 `tick`(含不重入 `execIng`、失敗出口 R06、`onTrace`).
  3. 不在建構子內同步呼叫:`new` 之後才掛上之監聽(`openOnce`、`error` 等)仍收得到首輪之事件,`onTrace` 之 `start` 先於首輪(順序 start → tick n=1 → request n=1 → result n=1).監聽晚於首輪往返才掛者(例如 `await` 之後)可能錯過首輪事件,JSDoc 與 README 已載.
  4. `clearBroadcast` 清除尚未觸發之首輪計時器(含於 `onTrace` 之 `start` 回調內停止),停止後不發出任何輪詢(R07).
- 盤點:`grep -n "tFirst\|setInterval(tick\|let tick" src/WServBroadcastClient.mjs`
- 站點:`Cl` 之 `let tick`、`tFirst = setTimeout(tick, 0)`、`t = setInterval(tick, timePolling)`、`clearBroadcast` 內之 `clearTimeout(tFirst)`(皆已套);伺服端無前端輪詢,不適用.
- 測試:`test/unit-client-first-poll.test.mjs`(6 案:首輪立即與事件順序、不於建構子內同步、假時鐘釘住 1/T/2T/3T 之時點、首輪在途不重入、首輪前停止含 `start` 回調內停止、建構與首輪不使執行環境印出計時器警告〔全新子行程〕).

### R16 觀察回調之後、其後動作之前判斷是否已停止(2026-12-21 bc1424,外部審查,主控判定)

- 緣由:`opt.onTrace` 之回調於內部事件當下同步呼叫,使用端可能在回調內呼叫 `clearBroadcast()`.修前前端 `tick` 於 `trace('tick')` 之後未判斷是否已停止即呼叫 `pollOnce()`,`execPolling` 於 `trace('request')` 之後直接呼叫 `execute`:於這兩個回調內停止者,該輪仍發出輪詢(給了 `getToken` 者仍呼叫 `getToken`),停止後仍通知 `request`、`result`(與 JSDoc「停止後除停止當下已在進行之那次派發之 deliver 與 report 外不再通知」不符).
- 規則:
  1. 每個 `trace` 呼叫之後、其後動作之前須判斷是否已停止;已停止者不發出輪詢、不呼叫 `getToken`、不再通知(停止當下已在進行之那次派發之 `deliver`/`report` 與伺服端補發除外,見 R13-2).依其後動作之性質:其後動作為「經 `eeEmit` 之事件」者,由 `eeEmit` 於排定時與派發當下之停止閘門涵蓋(R01),不重複判斷;其後動作為「取得 token 或發出請求」者,於 `trace` 之後明確判斷(站點 C2、C4).
  2. 判斷置於 `if (trace)` 區塊內:只有 `onTrace` 回調能在該同步區段內使 `cleared` 改變,未給 `onTrace` 者不增加任何呼叫(行為、時序與效能同修前).
  3. 不變式:`execIng` 為 true 若且唯若有已開始而尚未收尾之輪(收尾為 `finally`、`catch` 或 `tick` 回調內停止之早退);早退者自行解除.停止為終態、計時器已清,其後無下一輪,故停止後 `execIng` 之值不可觀察(成對變異:移除重置與改為 true 皆存活,見報告).`stop` 之 `inflight` 語意為「有進行中之輪詢」(本輪已開始而尚未結算,含尚未發出請求者,例如取得 token 期間),故停止於 `tick`、`request` 回調內者為 true,與取得 token 期間停止者一致.
  4. 已停止者 `execPolling` 回傳已結算為 `null` 之 Promise:與取得 token 期間已停止者同路徑,由呼叫端 `.then(res)` 首行之 `if (cleared) return` 略過,結算值不被讀取.
- 盤點:`grep -n "trace(" src/*.mjs`(命中 20 處,與下表逐一對應;命中數變動即須回頭補表).
- 站點表(`Cl`=`src/WServBroadcastClient.mjs`、`Sv`=`src/WServBroadcastServer.mjs`、`Ge`=`src/genEeEmit.mjs`;行號以 `grep -n` 重定位為準):

| # | 站點 | 其後之動作 | 須判停止 | 處置 |
|---|---|---|---|---|
| C1 | `Cl` `trace('stop')`(`clearBroadcast` 末) | 無 | 否 | 不適用 |
| C2 | `Cl` `trace('request')`(`execPolling`) | 呼叫通訊物件之 `execute` | **是** | **本輪新套**:`if (cleared)` 回傳已結算為 null 之 Promise;修前紅 |
| C3 | `Cl` `trace('tick', skipped:true)` | `return` | 否 | 不適用 |
| C4 | `Cl` `trace('tick', skipped:false)` | `pollOnce()`(呼叫 `getToken`、發出請求) | **是** | **本輪新套**:`if (cleared) { execIng = false; return }`;修前紅 |
| C5 | `Cl` `trace('result', invalid)` | `failPolling` → `eeEmit('error')` | 已由 `eeEmit` 閘門涵蓋 | 已套(排定時判斷 `isCleared`);測試釘住(綠於修前) |
| C6 | `Cl` `trace('result', ok)` | `eeEmit` openOnce/open/missed/broadcast 與記號、`connFirst`、`connIng` 寫入 | 已由 `eeEmit` 閘門涵蓋 | 已套;停止後狀態寫入無讀取者;測試釘住 |
| C7 | `Cl` `trace('result', error)`(`.catch`) | `failPolling` → `eeEmit('error')` | 已由 `eeEmit` 閘門涵蓋 | 已套;測試釘住 |
| C8 | `Cl` `trace('result', error)`(`tick` 之 `catch`) | `failPolling`、`execIng = false`(收尾須執行) | 其後之動作已由 `eeEmit` 閘門涵蓋;**通知之前亦須判斷**(停止可發生於通訊物件之 `execute` 內) | 已套(2026-12-28,sb1767):`if (!cleared)` 包住 `trace` 與 `failPolling`,收尾於其外、不可略過;不得早退;測試釘住 |
| C9 | `Cl` `trace('start')` | `return` | 否 | 不適用(首輪前停止由 R15 之 `clearTimeout(tFirst)` 與測試涵蓋) |
| G1 | `Ge` `trace('report', via:'console')`(`reportListener` 之停止後/error 監聽器/無監聽者路徑) | `return` | 否 | 不適用 |
| G2 | `Ge` `trace('report', error 監聽器拋錯, via:'console')` | 緊接通知原事件之 `report`(via:'event') | 否(契約) | 不適用:同一次派發之 `report` 於停止後照常通知(JSDoc 明載) |
| G3 | `Ge` `trace('report', via:'event')` | 無 | 否 | 不適用 |
| G4 | `Ge` `trace('report', src:'error', via:'console')` | `return false` | 否 | 不適用 |
| G5 | `Ge` `trace('deliver')` | `reportListener`(於呼叫當下判斷 `isCleared()`) | 已涵蓋 | 已套:停止於 deliver 回調內者通報改走診斷輸出(via:'console'),不發 error 事件;測試釘住 |
| G6 | `Ge` `trace('report', 'internal error')` | `return false` | 否 | 不適用 |
| G7 | `Ge` `trace('emit')`(`eeEmit`) | 無(事件已排定,派發當下受閘門) | 否 | 不適用 |
| G8 | `Ge` `trace('emit', final)`(`eeEmit.final`) | 無 | 否 | 不適用 |
| S1 | `Sv` `trace('alive')`(轉交 wsemi alive 之 enter/leave/tick/stop) | wsemi alive 續行 `evEmit('message')` → 本套件 message 監聽:`delivered` 查寫、`eeEmit`(離線者之佇列於轉交**前**即刪除,見 R12;未給 `onTrace` 者才於此處刪) | 已涵蓋 | 已套:停止後 `broadcastMessages` 為新 Map、`delivered` 已清、`eeEmit` 受閘門;alive 自身之停止判斷在 wsemi(`alive.mjs` 之 `cleared`);測試釘住 enter 與 leave |
| S2 | `Sv` `trace('stop')` | 無 | 否 | 不適用 |
| S3 | `Sv` `trace('prune')` | `noticeFull()` → `eeEmit('error')`(滿額之彙總,R17) | 已由 `eeEmit` 閘門涵蓋 | 已套(2026-12-24;原為計時器回呼末行);測試釘住(回調內停止後不再修剪、不發彙總) |

  全集 20 處:須判而本輪新套 2(C2、C4)、已由閘門涵蓋而已套 7(C5、C6、C7、C8、G5、S1、S3)、不適用 11(C1、C3、C9、G1、G2、G3、G4、G6、G7、G8、S2);未套 0.伺服端無同形缺陷(S1~S3 皆無需新增判斷).
- 通知**之前**亦須判斷之站點(2026-12-28,sb1767):停止不只發生於 `onTrace` 回調內,亦可發生於使用端程式同步執行之其他區段,其後之 `trace` 即成為停止後之通知.逐一核對全部 `trace(` 與 `eeEmit(` 之前,同一段同步流程內有無使用端程式:前端 `getToken` 與通訊物件之 `execute` 由 `pollOnce()` 同步呼叫,其同步拋錯或未回傳 Promise 者落入 `tick` 之 `catch`(C8,本次補);其餘(C5~C7)皆於回呼首行判斷 `cleared` 之後才通知.伺服端 `verifyPolling` 之結果於 `.then` 首行判斷,`failPoll` 只經 `eeEmit` 之閘門而無直接之 `trace`.
- 不涵蓋:wsemi `alive` 內部於其 trace 之後之處理(其自身以 `cleared` 判斷,屬 wsemi);`onTrace` 回調內呼叫 `mock.timers.tick` 使 `tick` 重入之病態情形(`execIng` 先於 `trace('tick')` 設為 true 之既有順序不動,保持不重入).
- 測試(2026-12-28 增):`test/unit-client-stop-in-trace.test.mjs` 另有「通訊物件之 execute 內停止」13 案(合格回應、reject、同步拋錯、未回傳 Promise 四種結束方式 × 未給/sync/async `getToken`,與未停止之對照 1),共 31 案;修前紅 2 案(未給 `getToken` 之同步拋錯與未回傳 Promise),其餘釘住既有判斷.
- 測試(2026-12-21):`test/unit-client-stop-in-trace.test.mjs`(18 案:tick 回調內停止 6〔未給/sync/async `getToken` × 首輪/第 2 輪〕、request 回調內停止 6〔同〕、result 回調內停止 4〔合格/不合協定/reject/同步拋錯〕、deliver 回調內停止 1、未停止之對照 1)、`test/unit-server-stop-in-trace.test.mjs`(3 案:alive enter、alive leave、prune;彙總者見 `test/unit-server-max-clients.test.mjs`).以事件同步,否定斷言之觀察窗為 `setImmediate` 加兩個計時器階段(停止後本應不發生之動作皆排定在先).修前紅(新案對修前 src):12 failing(tick 6、request 6),其餘 9 案綠於修前(釘住既有閘門).變異:`mutcheck` 4 項(改動行)+ 自訂 6 項,見報告.

### R18 前端得知廣播可能已遺失:記號與 `missed`(2026-12-25)

- 緣由:傳遞為至多一次(L3),遺失之情形有三:①前端逾在線逾時未輪詢成功;②伺服端重建;③伺服端已自佇列取走訊息,而回覆於途中遺失.修前前端無從得知:③於通訊物件自行重試而成功時,前端未曾轉為未連線,`open` 與 `error` 皆不發出;①、② 縱有 `open`,亦與「短暫失敗而沒有遺失」分不出.
- 規則:
  1. 記號:每個佇列為一物件 `{ id, n, msgs }`(`genQueue`),`id` 於建立時隨機產生(wsemi `genID`),`n` 為已取走之批數;記號為兩者組成之字串(`getMark`,單一定義).佇列隨離線刪除、隨進入新建(R12),故離線、伺服端重建後之記號必不同.**有取走訊息才加一**,沒有者不變:空回覆遺失時沒有遺失廣播,不得誤報.記號只作相等比較,前端不解析.
  2. 協定:前端每輪於輸入帶 `mark`(未知為空字串).伺服端於 `mark` 為字串時,以**取走前**之記號比對,非空且不同者判為遺失;取走後之記號與前端所給不同,或判為遺失者,回覆之首則為 `{ mode: 'mark', data: { mark: <取走後>, missed: <布林> } }`.其餘情形,及 `mark` 非字串者(不帶記號之前端),回覆只含訊息,與無此機制時相同.「判為遺失者」須獨立列為告知條件:前端所給恰等於取走後之記號時,只比較取走後者會漏告知.
  3. 每輪比對,直到前端帶回正確之記號為止皆告知;**不可只在佇列重建那次告知**,告知之回覆亦可能遺失.
  4. 比對、取走、取得取走後之記號須於 `poll` 之同一段同步流程內,其間不得有等待:通訊物件逾時而重試者,同一前端可有兩筆帶相同記號之輪詢在途,處理次序不定,各以處理當下之佇列為準;前端採用任一筆之回覆,皆或得訊息、或得遺失之告知.注入鉤子者,記號於呼叫鉤子前自輸入複本取出(R11-3).
  5. 前端所給之值不可信:只作比較,不留存、不寫入事件、觀察回調與診斷輸出;給錯者只影響該前端自己.記號不是憑證,不作身分之依據.
  6. 前端:記號於派發之前記下(`takeMark`),輪詢失敗不改變之;`data.mark` 不是非空字串者略過該則.`missed` 恰為 `true`,或已連線(`openOnce` 已發)而至今才首次得知記號者(原伺服端不告知記號而已換為告知者),發出事件.同一次回覆之次序為 `openOnce`、`open`、`missed`、`broadcast`:使用端於 `missed` 重新取得完整狀態,其後之廣播為新的變更.停止後不發出(經 `eeEmit` 之閘門,R01).
  7. `missed` 之語意為「**可能**已遺失」,不帶參數:佇列重建者已無從得知期間是否有廣播,一律告知.首次連線不發出(尚無所知之記號):以廣播維持狀態者本就於 `openOnce` 取得完整狀態,`openOnce` 之前遺失者由其涵蓋,故不必另於 `open` 補取.
  8. `hasClient(clientId)`(伺服端):該 clientId 是否在線之布林,供 `clientLeave` 送達時確認是否已重新在線(R11-10),不複製在線資料;以佇列之有無判定,與名額之計數同一來源(`isFull` 亦呼叫它,R17-B1);不是有效 clientId 者與停止後皆為 `false`,不拋錯.
  9. 相容:新前端連不告知記號之舊伺服端、不帶記號之舊前端連新伺服端,皆照常收廣播而無 `missed`;已連線之新前端,其伺服端由舊換新者發出一次(規則 6).
  10. 佇列與記號在單一行程之記憶體內:多個伺服端行程時,同一前端之輪詢須固定到同一行程,否則每次換行程皆判為可能遺失(README、JSDoc 已載;不跨行程共用佇列).
  11. 交出之訊息為副本(2026-12-28,sb1767):各佇列共用同一份訊息物件(R17-B8),輪詢取走時以 `broadcast` 所用之同一函數(wsemi `cloneData`,循環保留,位元組值整塊複製而不共用記憶體,函數、`Error` 等無法複製者為原物件;`getMessages` 與交給 `verifyPolling` 之輸入亦同)複製後才交出,收到者改動它不影響其他前端尚未取走者與 `getMessages`;沒有訊息者不複製.批數**先**加一再複製:複製失敗者該批視同沒有送達,該次輪詢以固定訊息拒絕,下一輪判為遺失.每次取走之成本隨訊息之屬性個數增加,位元組值則很低,不得改回逐一走訪索引之 lodash `cloneDeep`,見 `sgud/exp/experience.md` E52.
  12. 無法複製與無法以 JSON 表示之資料(2026-12-30,bc1871):
      - 使用端直接呼叫之 `broadcast`、`getMessages` 複製失敗(巢狀過深而堆疊溢位、屬性讀取即拋錯)時,由 `copyData` 拋固定訊息 `invalid data: must be a value that can be copied`,原因放於 `cause`;`broadcast` 先複製再推入,故該次不進入任何佇列.停止後 `broadcast` 不檢查資料.不設深度上限之選項.
      - 輪詢取走與交給 `verifyPolling` 之輸入不走 `copyData`:由 `failPoll` 以 error 事件通知(`err` 為原錯誤)並以固定訊息拒絕,是遠端觸發之路徑,不以拋錯表達.
      - 資料須能以 JSON 表示(通訊服務另支援之位元組值亦可):`undefined` 送達前端為 `null`(前端以 `get(r, 'data', null)` 取值,故同一行程內直接交付者亦同),陣列之空洞不保留.刻意不改,JSDoc 與 README〈What can be broadcast〉已載.
      - 盤點:`grep -n "cloneData(\|copyData(" src/*.mjs`(命中 5 列:`copyData` 內 1、走 `copyData` 者 2〔已套〕、輪詢取走 `Sv:312` 與驗證用之輸入 `Sv:361`〔刻意不套〕).測試:`test/unit-server-data.test.mjs`.
- 盤點:`grep -n "genQueue(\|getMark(\|takeMark(\|'mark'\|'missed'\|hasClient" src/*.mjs`
- 站點:伺服端——`genQueue` `Sv:34-36`、`getMark` `:40-42`、`hasClient` `:259-261`(掛載 `:529`)、讀取記號 `:389`、建立佇列 `:300`、取走前之比對 `:305`、批數 `:310-313`、告知 `:316-321`;前端——所知之記號 `Cl:210`、`takeMark` `:213-229`(呼叫 `:342`)、輸入 `:272`、`:282`、派發 `:357-359`.全部已套.
- 刻意不套:①以 `open` 兼表遺失——自行重試而成功者未曾斷線,發 `open` 為不實,且 `open` 於沒有遺失時亦發出;②重送遺失之廣播(保存已取走者直到前端確認)——改變「至多一次」之契約,須另設留存上限(R17),不在本套件之定位;③告知遺失之則數或內容——佇列重建後伺服端已無從得知.
- 測試:`test/unit-server-mark.test.mjs`(協定逐項、兩筆在途以相反次序處理、鉤子改動輸入、不留存、複製失敗者下一輪判為遺失〔2026-12-28〕)、`test/unit-server-polling-input.test.mjs`(交出者為副本:改動不及其他 clientId 之佇列與 `getMessages()`;無法複製之值與位元組值〔2026-12-28〕)、`test/unit-client-missed.test.mjs`(記號之帶出與記下、次序、不合之則、停止)、`test/unit-missed-link.test.mjs`(兩端以記憶體內通道相連而假時鐘:離線逾時、重建、回覆與告知之回覆遺失、連續多次遺失而每次皆含訊息、首次回覆遺失、兩向相容、伺服端由舊換新)、`test/api-broadcast-missed.test.mjs`(真 w-conver-hapi:以轉送器切斷一次與連續兩次回應、同一埠重建而兩個前端各一次)、`test/unit-server-has-client.test.mjs`.
