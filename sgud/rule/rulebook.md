# 規則帳本

本檔為套件設計與開發階段之規則帳本,為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.

- 建立:2026-10-13(run01 審計,設計階段);更新:2026-10-13(run02 依主控任務 20261013135951 之 run01 複審裁決實作);2026-10-13 夜(主控任務 20261013214634 之 run02,依該任務之 run01 複審裁決實作 T3:R10、R01 範圍限制、R04、L1、L7、L8);2026-10-23(主控任務 20261023213314 之 broadcast-run01,輪詢身分驗證鉤子:新增 R11、L9–L11,R01–R10 站點行號依此次實作重編);2026-10-24(同任務之 broadcast-run03:新增 R12 離線時先清佇列再發 clientLeave,R01–R11 之 `Sv:` 行號換算見 R12「站點行號說明」).2026-12-24(排程第 1499 項:入口檢測改嚴、遠端能使之增加之狀態設上限;改 R02–R05、R07、R11–R14、R16,新增 R17 與 D1–D6 對照;R01–R12 之 `Sv:`、`Cl:`、`Ge:` 行號全部重取;同日第二輪:R11 新增規則 9〔驗證期間重新進入者拒絕,L13 根除〕,改 R02、R04、R12–R14、R17,新增 L14,第 1、2 節之行號再重取).2026-12-25(廣播可能遺失之告知:新增 R18;前端取得 token 之時限:改 R11,L14 根除;R01、R02、R05–R07、R10–R14、R16、R17 同步,`Sv:`、`Cl:` 行號全部重取).站點行號為最近一次實作後之工作樹(提交前).矩陣格號見 `tmp/輪詢協定與停止-全盤.md`(M1–M12)與 `tmp/run03-中止在途輪詢-全盤.md`(停止時點 S0–S13 × 輸出 O1–O9).
- 站點判準三種:已套/未套/刻意不套(附理由).簡稱:`Cl`=`src/WServBroadcastClient.mjs`、`Sv`=`src/WServBroadcastServer.mjs`、`Ge`=`src/genEeEmit.mjs`.

## 1. 規則

### R01 派發之單一擁有者與停止閘門

- 規則:本套件之事件一律經 `Ge` 派發(脫勾 1ms、監聽器拋錯隔離、error 為 `{msg,err}`);停止後(含停止前已排定、停止時在途之輪詢結果)不再派發本套件之事件,於派發當下判斷;唯伺服端停止時之補發(clientLeave/clientChange)走 `eeEmit.final`;停止後之監聽器拋錯通報(含補發事件之監聽器)一律改為診斷輸出(原 console.error,2026-10-31 起經 wsemi `getDiag`,預設只輸出標籤與安全摘要,見 R14);本套件自發之 error 於派發當下無 error 監聽者時同.
- 盤點:`grep -n "eeEmit(\|eeEmit.final(\|eeEmit.withToken(\|ev.emit(" src/*.mjs`
- 站點:經 eeEmit——`Cl:172`(error,唯一出口,failPolling 內)、`:314` openOnce、`:319` open、`:325` missed(R18)、`:332` broadcast;`Sv:179` clientEnter、`:185` clientLeave、`:187` clientChange、`:259` error(滿額之彙總,R17)、`:305` error(failPoll)、`:383` error(拒絕,R11)、`:391` error(驗證期間已重新進入,R11)、`:414` error(放行後回覆再失敗之保底,R11);補發 `Sv:483`、`:484`(final);原生 emit 只在 `Ge:82`、`:125`(唯一擁有者).停止判斷:`Ge:72`、`:102`、`:165`;前端在途結果早退 `Cl:291`、`:341`(含中止所致之拒絕,R10)、`Cl:243`(getToken 期間停止,R11)、`Cl:226`、`:277`(觀察回調內停止,R16);伺服端 `Sv:319`(已停止者,R07)、`:376`、`:407`(驗證結算後,R11).全部已套.(2026-12-25 後之行號.)
- 範圍限制(刻意):通訊物件自身之事件不在本規則內(其他呼叫之 error 於停止後照常);本套件輪詢之請求、重試與其 error 由 R10 中止(通訊物件須支援 opt.signal,不支援者見 L1);呼叫當下那次派發之其餘監聽器仍會收到(含於通訊物件之 error 監聽器內停止者;與 DOM 相同,不包裝監聽器).(原載「通訊物件自身之事件與重試不在本規則內(裁決 Q8)」,2026-10-13 依 w-conver-hapi 2.1.8 之 opt.signal 改寫.)
- 生態約定與刻意不套(使用者裁示,2026-10-13 審計後;2026-11-22 自自動記憶提取):共用 w-conver-hapi 事件物件上之 `'error'` 事件,生態內約定形狀為純物件 `{ msg, err }`——`msg` 為人可讀字串(沿用舊字串文字),`err` 為原錯誤或造成錯誤之值(無則 null),可帶額外脈絡欄位;不用 Error 實例(其 `String()` 與 `instanceof` 之優勢使用端皆未用,且會連帶改 w-sync-webdata).wsemi 監聽器拋錯通報之形狀 `{ fun, name, msg, args }` 其 `msg` 為所拋之 Error,故須轉為 `{ msg: 'listener of event[<name>] error', err }`(本套件於 `src/genEeEmit.mjs` 之 `reportListener`).起因:修前同一事件物件並存四種形狀(字串、`{msg,err}`、原值、wsemi 通報),使用端多只 `console.log(err)` 或轉送,故無正式程式因而壞.現況:只有 w-sync-webdata 與本套件採 `{ msg, err }`(2026-11-22 核對:w-conver-hapi 之 `WConverhpClient.mjs`、`WConverhpServer.mjs` 仍發字串).**刻意不套**:推廣至 w-conver-hapi、w-serv-webdata、w-serv-hapi,及把監聽器通報之轉換收進 wsemi 單一 helper——使用者裁示暫緩,日後由 agent 跨全部套件統一設計;未經要求不再提議,`genEeEmit` 維持現狀(本條與 R14 之診斷輸出為兩事).
- 測試:`test/unit-client-clear.test.mjs`、`test/unit-server-clear.test.mjs`(新增各案)、`test/unit-listener-error.test.mjs`(拋錯隔離、Q2)、`test/api-broadcast-polling.test.mjs`(在途停止).

### R02 協定邊界雙向驗證

- 規則:前端驗回應——須為陣列且元素皆為具字串 mode 之物件,否則整包以輪詢失敗通知(err 為回應原值),不發 openOnce/open;只派 mode 為 broadcast 者,mode 為 mark 者為記號之告知(R18),其他 mode 略過(向前相容).伺服端驗請求——①clientId 須為長度 1 至 128 之原始字串(不裁切、不限字元種類),否則只 `pm.reject('[sys:polling] invalid clientId')`;②輸入之 `__sysToken__` 為字串且長度大於 16384 者只 `pm.reject('[sys:polling] invalid token')`(不論有無鉤子;非字串者交鉤子判斷).兩者皆不發事件、不寫佇列、不交給在線偵測、不呼叫鉤子、不記入遮罩清單.clientId 之判定兩端共用 `src/checkClientId.mjs`(單一定義):前端之通訊物件所帶 clientId 不合者視為未給而隨機產生,不送出必被拒之值;給了而不合者 `opt.debug` 恰為 `true` 時提示一次,全文 `[w-serv-broadcast WServBroadcastClient] invalid instWConverClient.clientId: must be a string of 1 to 128 characters, using default a random value`(不含值;以 wsemi `getOptReader` 之 `name` 讀取).兩個長度皆以字串之 `length` 計,非位元組數.輸入之 `mark` 不檢查其值:只作相等比較而不留存,非字串者視同未帶(R18).
- 盤點:`grep -n "isValidRes(\|checkClientId(\|, checkClientId,\|> TOKEN_LEN_MAX" src/*.mjs`(命中 5 處:前端 2、伺服端 2、定義 1).
- 站點:`Cl:133-135`(定義)、`:296`(已套)、`Cl:114-118`(前端之 clientId,已套);`Sv:338-341`(clientId)、`:344-348`(token 長度)(已套;皆先於名額與鉤子).
- 測試:`test/unit-client-response.test.mjs`、`test/unit-server-polling-input.test.mjs`(128／129,含中文字)、`test/unit-client-construct.test.mjs`(前端之 128／129,含中文字;不合者之提示)、`test/unit-server-verify-polling.test.mjs`(token 16384／16385,有無鉤子,含中文字)、`test/api-broadcast-polling.test.mjs`.

### R03 以遠端可控字串為鍵之字典用 Map

- 規則:以 clientId 等前端可控之值為鍵者用 Map(只需成員與否者用 Set),不用一般物件與 lodash get/set 之路徑語意;對外回傳一般物件時以 `Object.fromEntries` 建立(任意鍵皆為自有屬性).
- 盤點:`grep -n "broadcastMessages\|delivered" src/WServBroadcastServer.mjs`
- 站點:`broadcastMessages`(Map)`Sv:141`、`:184`、`:239`、`:272-282`、`:438`、`:446`、`:475`、`:509-516`;`delivered`(Set,data 恆由 clientId 組成而不需留存)`Sv:149`、`:157`、`:160`、`:479-486`(皆已套).對照:`node_modules/wsemi/src/alive.mjs` 用無原型物件(已套).
- 測試:`test/unit-server-polling-input.test.mjs`.

### R04 建構先驗後配(原子化)

- 規則:順序為「檢查通訊物件會用到之全部方法 → 檢查 opt 與給錯即拋之選項 → 指派掛載屬性 → 註冊監聽 → 起計時器」,任一步拋錯皆不殘留計時器、監聽與掛載屬性;通訊物件與 opt 皆無效時先報通訊物件之錯(兩端同).伺服端檢查 emit/on/off,前端檢查 emit/on/execute 與執行環境之 AbortController(R10 所需;缺者以描述性錯誤 `AbortController is not available` 拋出,與其他檢查同形,裁決 Q1 方案 A').方法以 wsemi `isCallbackFun` 判定:async generator 函數(呼叫只得迭代器,本體不執行)與已撤銷之 Proxy 視為不可用.選項於入口依 `OPT_KEYS` 之序各讀一次:業務鍵在前,`logDetail`、`funLog` 在後,`debug` 最後(跨套件規格 V11);各鍵一律經 `rd` 之檢測讀取,不用只取值之 `rd.read`,使給錯者皆有 `opt.debug` 之提示.
- 盤點:`grep -n "throw new Error\|setInterval\|\.on('execute'\|instWConver\(Server\|Client\)\.[a-zA-Z]* =" src/*.mjs`
- 站點:前端檢查 `Cl:79-92`(AbortController 為 `:90-92`)、getToken 與 opt 本身 `:103`(R11)、AbortController 之建立 `:129`(不持有計時器或監聽)、指派 `:164`、計時器 `:367`(`tFirst`,首輪,R15)與 `:370`(已套);伺服端檢查 `Sv:125-127`(emit/on/off)、verifyPolling 與 opt 本身 `:131`(R11)、指派 `:496-500`、監聽 `:503`、計時器 `:506`(已套).
- 刻意不套:伺服端未給/非有效物件時改用 evem 建立不連線之實體(`Sv:119-122`;族內伺服端同型,w-serv-webdata 之 `sgud/rule/rulebook.md:43`),已載於 JSDoc.
- 測試:`test/unit-client-construct.test.mjs`、`test/unit-server-construct.test.mjs`.

### R05 計時參數為 1 至計時器上限之整數,無效取預設

- 規則:使用端可給之計時參數一律以 wsemi `getOptReader` 之 `rd.int(鍵, 預設, { use: 'timer', min: 1 })` 讀取(收數字字串;0、小數、`'0x10'`、`Infinity`、大於 2147483647 者取預設,不夾值;跨套件規格 K3、K4);不用 `ispint`(收 `'0x10'`);協定上 timePolling 須明顯小於伺服端在線逾時 10 秒(JSDoc).
- 盤點:`grep -n "setInterval(\|setTimeout(\|rd.int(" src/*.mjs`.
- 站點:前端 `timePolling`(`Cl:110`)、`tokenTimeoutMs`(`Cl:106`,R11)、伺服端 `checkTimeoutMs`(`Sv:134`,R11)(已套);`Sv:506` 之計時器固定 1000(刻意不套:常數).`maxClients`(`Sv:137`)非計時參數,同以 `rd.int` 讀取,見 R17.
- 刻意不套:伺服端之在線逾時不開放為選項(如 `opt.timeAlive`),維持固定 10 秒並文件化(2026-10-13 run01 審計,裁決 Q9:無使用端需求;即 L3「只做 F-1」所未採之 F-6).`Sv` 之 JSDoc 與 README 已載固定 10 秒;無新需求不重提.
- 測試:`test/unit-client-construct.test.mjs`、`test/unit-client-token-timeout.test.mjs`(tokenTimeoutMs 之有效值與無效值)、`test/unit-server-verify-polling.test.mjs`(checkTimeoutMs 之有效值與無效值).

### R06 輪詢失敗之單一出口

- 規則:前端「connIng=false 並發 `{ msg:'[sys:polling] error', err }`」只寫一處(failPolling),reject、同步拋錯、回應不合協定三處共用.
- 盤點:`grep -n "connIng = false\|failPolling" src/WServBroadcastClient.mjs`
- 站點:定義 `Cl:170-173`;呼叫 `:300`、`:348`、`:358`(已套;R11 之 getToken 拋錯/reject/逾時亦經 `:348`).
- 測試:`test/unit-client-response.test.mjs`(「曾連線後各類失敗」案).

### R07 停止為終態且冪等

- 規則:clearBroadcast 可重複呼叫、可於監聽器內呼叫;伺服端停止後不處理輪詢,停止當下已收到者皆有回覆——驗證在途者立即以 `[sys:polling] stopped` 拒絕(不等鉤子,時限計時器一併清除),於同一次 execute 派發中、比本套件早註冊之監聽內停止者亦同;停止後才到者因監聽已移除而不由本套件回應(L8).broadcast 無作用、getClients 回 `[]`、hasClient 回 `false`、getMessages 回 `{}`;補發以「已送達使用端之 clientEnter 且尚未送達 clientLeave」為準,data 恆為 `{ clientId }`.
- 盤點:`grep -n "clearBroadcast\|if (cleared)" src/*.mjs`
- 站點:前端 `Cl:141-163`(冪等 `:142-144`、首輪計時器 `:146`〔R15〕、中止 `:152`、結束取得 token 之等待 `:155-157`〔R11〕);伺服端 `Sv:319-322`(onExecute)、`:376-379`(驗證結算後)、`:430`(broadcast)、`:452-493`(clearBroadcast;結束在途驗證 `:470-472`)、`:149` 與 `:155-162`(delivered 與 onDeliver)(皆已套).
- 測試:`test/unit-server-clear.test.mjs`、`test/unit-client-clear.test.mjs`.

### R08 同一事件物件只建構一個

- 規則:同一事件物件只能建立一個前端/伺服端實體,重建前須先 clearBroadcast.
- 站點:兩端 JSDoc `@param`(已套,文件化).
- 刻意不套:防護碼(裁決 Q7:屬誤用;與 w-sync-webdata 同作法只寫文件).

### R09 共用 execute 通道之責任

- 規則:本套件之 execute 監聽只處理 `[sys:polling]`,其他函數名由應用端註冊監聽回應;本套件之監聽須先於「對所有函數名皆回應」之監聽註冊.
- 站點:`Sv:314-316`(只處理 `[sys:polling]`,已套);JSDoc(已套).
- 刻意不套:只有本套件一個監聽時以錯誤拒絕其他函數名(K8,裁決 Q1:以 listenerCount 推測是否唯一監聽為脆弱之推測式判斷).
- 補充(2026-10-23,R11/L12):提供 verifyPolling 後本套件之回覆為非同步,「本套件之監聽須先於全回應者註冊」不再足夠——後註冊且同步回應 `[sys:polling]` 之監聽仍會先結算;該類監聽須自行略過 `[sys:polling]`.
- 測試:`test/unit-server-polling-input.test.mjs`(「其他函數名不回應」鎖定).

### R10 停止中止本層之在途請求(前端)

- 規則:每個前端實體於建構時建立一個 AbortController(唯一擁有者),只交給本套件之輪詢——`execute('[sys:polling]', { clientId, mark }, cbProgress, { signal })`(有 `getToken` 者另帶 `__sysToken__`,R11;`mark` 見 R18)為唯一交出點;clearBroadcast 先 `cleared = true` 再 `abort()`(中止之拒絕以微任務送達,由 `cleared` 早退,不派發、不輸出);在途結果之早退保留(不支援 opt.signal 之通訊物件、停止前已 settle 者仍落此,R01).中止只及本實體之輪詢:同一通訊物件上之其他呼叫、停止後於同一通訊物件重建之新實體不受影響.
- 承諾(JSDoc `Cl:40`,裁決 Q3):通訊物件支援 execute 之 opt.signal 者(WConverhpClient ≥ 2.1.8),停止後該請求不再重試、不再發出其 error 與重試訊息、不再呼叫 getToken;本套件除已排定之派發計時器(1ms 內觸發而不派發)外不再持有計時器與在途之請求(行程可立即結束).不支援者見 L1.
- 對通訊物件與執行環境之要求(JSDoc `Cl:31`;裁決 Q8 以文件規範,不改每輪一個控制器):包裝 execute 者須原樣轉交第 4 參數;通訊物件須於每次呼叫結束移除其掛於 signal 之監聽,且該監聽不得拋錯(Node 之 EventTarget 以 uncaughtException 回報);執行環境須內建 AbortController(R04).
- 盤點:`grep -n "AbortController\|signal\|abort()" src/WServBroadcastClient.mjs`
- 站點:建構檢查 `Cl:90-92`(R04);唯一擁有者之建立 `Cl:129`;唯一交出點 `Cl:230`(execPolling;R11 之 getToken 路徑亦經此);中止 `Cl:152`(於 `cleared = true` `:145` 之後);在途結果早退 `:291`、`:341`(保留,R01);JSDoc `Cl:31`(對通訊物件與執行環境之要求)、`Cl:40`(停止承諾).全部已套.
- 刻意不套:每輪一個 AbortController(方案 B,裁決 Q8:不移除監聽之自訂通訊物件屬契約外);特性偵測而無 AbortController 者退回現況(方案 C,裁決 Q1:族內唯一使用者 w-serv-webdata 亦要求 AbortController,退路走不到).
- 測試:`test/unit-client-abort.test.mjs`(U-1 交出 signal、U-2 停止當下中止且拒絕不派發、U-3 重建之新實體獨立)、`test/unit-client-abort-noac.test.mjs`(U-4' 缺 AbortController 時建構拋錯且不殘留計時器)、`test/api-broadcast-polling.test.mjs` 之 describe「api client stop」(A-1 退避中、A-2 在途、A-3 重入、A-4 閒置、A-5 應用端自身之請求不受影響、A-6 伺服端恢復後不見已停止之前端、A-7 對照組(不支援 opt.signal)、A-8 getToken 懸置中),子行程工具 `test/tools/childClientStop.mjs`.

### R11 輪詢之身分驗證由使用端注入之鉤子負責,於任何副作用之前呼叫(2026-10-23 broadcast-run01;跨套件原則「框架不驗證 token,只呼叫使用方注入之函數」)

- 規則(伺服端 `opt.verifyPolling(input)`):
  1. 放行判準:回傳(或 resolve,thenable 以 Promise 吸收)**嚴格 `true`** 才放行;其他值(含 `1`、`'user-1'`、`{}`、`Object(true)`)、同步拋錯、reject、逾時(規則 8)一律拒絕.
  2. 拒絕處置:`pm.reject('[sys:polling] permission denied')`(固定訊息,不含原因)、**不建立任何狀態**(不寫佇列、不呼叫在線偵測、不取出已在線者之佇列、不刷新其在線資料)、發 error `{ msg: '[sys:polling] permission denied', err: <鉤子回傳值> }`;鉤子本身拋錯/reject 發 `{ msg: '[sys:polling] verifyPolling error', err: <所拋之值> }`(兩者回前端之訊息相同).
  3. 呼叫時點與快照:onExecute 內、**任何副作用之前**;全部副作用集中於 `poll()`,只在放行後呼叫(未注入者直接同步呼叫 `poll()`).已注入者先取一份 `inp = cloneDeep(input)`(保留循環參照),clientId 與 token 長度之檢查、記號之比對、交給鉤子者**皆為同一份,不再讀原輸入物件**(「檢查之值即使用之值」:同一事件物件上其他 execute 監聽共用同一 input、或其屬性為 getter 時,驗證與使用不致分歧);交出後本套件只用已取出之 clientId 與記號,故鉤子對它之改動不影響本套件.未注入者只讀 clientId、`__sysToken__` 與 `mark` 各一次,不複製.判斷順序(先到者先回):函數名 → 已停止 → clientId → token 長度 → 名額 → 記住 token → 讀取記號 → 驗證 → 已停止 → 驗證結果 → 是否已重新進入(規則 9)→ 名額 → 建立狀態並回覆.
  4. 交使用端之 data:**恆為 `{ clientId }`,不論是否注入鉤子**(2026-12-24;原為剝除 `__sysToken__` 後之輪詢輸入).clientEnter、clientLeave(含自然離線與停止補發)每次以新物件發出,在線偵測亦只收 `{ clientId }`(getClients);輸入之其他欄位(含 token 與記號)於該次輪詢結束後即不留存,需要者於鉤子內取得並自行保存.理由:①輸入由前端決定,在線期間留存之則大小無從限制(R17);②憑證不得進入事件資料與日誌,只交已檢查之 clientId 即無從帶出.不改動呼叫端之輸入.固定鍵 `__sysToken__` 仍以 `src/pollingTokenKey.mjs` 為單一定義.
  5. 停止:驗證在途時 clearBroadcast,各該輪詢立即以 `[sys:polling] stopped` 拒絕,不等鉤子(2026-12-24;原為不回應);鉤子其後之結果(true/false/拋錯皆然)捨棄,不建立狀態、不發任何事件(含 error)、不成為未處理之 rejection.停止後才到之輪詢不呼叫鉤子.
  6. 放行後之處理或回覆失敗(`poll()` 內拋錯、`pm.resolve` 拋錯):未停止者以 `failPoll` 發 `{ msg: '[sys:polling] error', err }` 並 `pm.reject('[sys:polling] error')`,使請求不懸置;`pm.reject` 亦拋錯者只再發一則 error,不成為未處理的 rejection(外審 sol#4 後補).
  7. 建構:以 `rd.strict` 讀取;給了非函數(undefined、null 除外;async generator 函數與已撤銷之 Proxy 亦視為非函數)或讀取即拋錯者拋 `invalid opt.verifyPolling: must be a function`,opt 本身不是一般物件者拋 `invalid opt: must be a readable object`(同一讀取拋出,兩端同),先驗後配(R04).sync generator 函數與 class 可通過建構,其呼叫結果不會是 `true`,故每次皆拒絕.
  8. 時限(2026-12-24):鉤子須於 `opt.checkTimeoutMs`(預設 10000ms,R05)內結算,逾時即依規則 2 拒絕,error 之 `msg` 為 `[sys:polling] verifyPolling (timeout) error`、`err` 為逾時錯誤;其後才得到之結果捨棄.作法:鉤子之結果先轉為不會 reject 之值,與停止用之 Promise 競速,外層以 wsemi `pmTimeout` 計時,故 `.catch` 只對應逾時——鉤子自己以任何值(含形似逾時或取消者)拒絕皆照規則 2 之 `verifyPolling error` 處理,不讀其屬性.停止用之 Promise 每次驗證各建一個,結算後自 `verifying` 移除.同步執行之鉤子無法中斷,時限對其無效(JSDoc 已載).
  9. 驗證期間離線並重新進入者拒絕(2026-12-24,L13 之根除):呼叫鉤子時在線之 clientId,於放行時若已是另一段在線期間(期間離線,而同一 clientId 又已重新進入),以規則 2 之固定訊息拒絕,發 `{ msg: '[sys:polling] permission denied', err: 'clientId re-entered during verification' }`;不取用其佇列、不刷新其在線期限.判斷以佇列物件之身分為準,不另增狀態:同一段在線期間沿用同一個物件(`poll` 以 `q.msgs.splice(0)` 就地取出,**不得換新物件**),離線時刪除、重新進入時新建.三種情形不拒絕:①呼叫鉤子時未在線(首次進入,含同一前端兩筆同時在途);②離線而無人重新進入(前端恢復連線之正常情形,**不得改為離線即拒**);③未離線而他筆輪詢先放行.同一前端自己重新進入後,其較早之在途輪詢亦被拒絕一次,下一輪照常.
  10. 使用端於鉤子內綁定 clientId 與身分者之契約(JSDoc、README 已載):歸屬之檢查與綁定須於鉤子最後一個 `await` 之後同步完成,隨即回傳 `true`;鉤子回 `true` 後仍可能因逾時、滿額、停止、規則 9 而不放行,此時沒有 `clientEnter` 與 `clientLeave`,綁定紀錄須自有清理;`clientLeave` 送達時該 clientId 可能已重新在線,解除前先以 `hasClient(clientId)` 為 `false` 確認(R18-8).
- 規則(前端 `opt.getToken`):每輪輪詢前同步呼叫(sync/async 皆可),回傳之字串放於輪詢輸入 `__sysToken__`(非字串取 `''`,使欄位不因傳輸時 undefined 而消失);拋錯、reject 或逾時 → 該輪**不發出輪詢**,經 `failPolling`(R06)通知並轉未連線,下一輪重新取得;取得期間停止 → 不發出輪詢(`cleared` 判斷,結果由停止判斷略過);execute 未回傳 Promise 者與未給 getToken 時同視為輪詢失敗(外層 Promise 會吸收非 Promise 之回傳值,故於 `pollOnce` 內明確檢查,外審 sol#5 後補);未給(undefined、null)→ 輸入恰為 `{ clientId, mark }` 且於計時器回呼內同步發出;非函數(判定同伺服端規則 7)或讀取即拋錯者拋 `invalid opt.getToken: must be a function`(R04);前端不限 token 長度(屬使用端自己之程式),JSDoc 載明伺服端之上限.
- 規則(前端取得 token 之時限,2026-12-25):每次呼叫須於 `opt.tokenTimeoutMs`(預設 10000ms,R05)內結算,逾時即該輪失敗(經 `failPolling`),`err` 為固定訊息 `getToken timeout` 之 `Error`,不含使用端之值;下一輪重新呼叫,不等前一次結束.其後才得到之 token 不送出,惟仍以 `remember` 記住(R14-3):使用端其後之錯誤可能含該字串;其後才 reject 者捨棄,不成為未處理之 rejection.作法同規則 8:結果先轉為不會 reject 之值,與停止用之 Promise 競速,外層以 `pmTimeout` 計時,故 `.catch` 只對應逾時.停止用之 Promise 每輪各建一個,**先建立才呼叫 `getToken`**(其內呼叫 `clearBroadcast` 者亦能結束等待);停止時隨即結束等待而清除時限計時器(R07).同步執行者無法中斷,時限對其無效(JSDoc、README 已載).
- 盤點:`grep -n "verifyPolling\|getToken\|tokenTimeoutMs\|pmTokenStop\|pollingTokenKey" src/*.mjs`
- 站點:伺服端——讀取與檢查 `Sv:131`(verifyPolling)、`:134`(checkTimeoutMs);訊息常數 `:191-199`;`verifying` `:202`;`verify` `:208-229`(鉤子唯一呼叫點 `:212`、時限 `:222`);`poll`(全部副作用)`:269-301`;`failPoll` `:304-307`;onExecute `:311-423`(取複本 `:333`、clientId `:336-341`、token 長度 `:344-348`、名額 `:351-354`、記住 token `:357`、讀取記號 `:361`、未注入之分流 `:364-367`、呼叫鉤子當下之佇列 `q0` `:371`、驗證鏈 `:372-416`〔停止 `:376`、拒絕 `:382-386`、重新進入之檢查 `:389-394`、名額 `:397-400`、放行 `:402`、放行後失敗之處置 `:405-416`〕);停止時結束在途驗證 `:470-472`;前端——檢查 `Cl:103`(getToken)、`:106`(tokenTimeoutMs);`fetchToken` `:201-216`(getToken 唯一呼叫點 `:204`、記住 token `:207`、時限 `:212`);停止時結束等待 `:155-157`;`pollOnce` `:237-257`(停止判斷 `:243`、固定鍵 `:249`、非 Promise 檢查 `:252-254`);JSDoc:`Sv:47`、`:53-55`、`:59`(error 內容),`Cl:28`、`:35`(opt.getToken)、`:36`(opt.tokenTimeoutMs).全部已套.
- 刻意不套:①(已於 broadcast-run02 改為套用,見規則 4:未注入時亦剝除;相容影響只限含該鍵之輸入,而該鍵只有設了 `getToken` 的新版前端才會送出,自有套件庫內唯一使用端 w-serv-webdata 目前未送該鍵,使用端盤點見 broadcast-run01 報告).其後 data 改為恆 `{ clientId }`,見規則 4.②(已於 2026-12-24 改為套用,見規則 8;原為「鉤子逾時由使用端自理」).③拒絕限流——error 事件數量等於被拒輪詢數(審計 4.8「限流不在本輪」),JSDoc 載明.④鉤子回傳身分物件——需求為 boolean,身分紀錄由使用端自行處理.⑤clientId 歸屬檢查——由鉤子負責(JSDoc 載明,輸入已含 clientId).
- 測試:`test/unit-server-verify-polling.test.mjs`(53 案:放行 9、拒絕 9、呼叫時點與範圍 3、停止 7〔含多筆在途、一筆已結算而另一筆在途、鉤子內同步停止(其結果為 true 或永不結算)〕、在線期限〔假時鐘〕1、驗證期間離線並重新進入〔假時鐘〕5、時限〔假時鐘〕4、時限與鉤子結果之分辨 3、token 長度 3、建構與相容 9〔含 async generator、已撤銷之 Proxy、存取器拋錯、sync generator、class〕)、`test/unit-client-get-token.test.mjs`(12 案)、`test/unit-client-token-timeout.test.mjs`(9 案:逾時與恢復、連線後逾時、預設值與無效值、逾時後之 token 與 reject、遮罩、固定訊息、計時器於完成與停止時清除、於 getToken 內停止)、`test/api-broadcast-verify-polling.test.mjs`(4 案,真 w-conver-hapi,埠 8098;含「伺服端未提供鉤子而前端有 getToken」).以下為歷次驗證之紀錄(當時之契約,2026-12-24 之結果見該次報告):變異驗證 22 點(21 點為真變異、全部被抓到,含「拿掉鉤子呼叫」S-M1、「鉤子移到副作用之後」S-M2;1 點為等價變異對照,存活如預期;於 41 條時跑,其後僅增 L12 釘選 1 條);修前(HEAD 之 src)跑同一批 41 條測試 35 條紅、6 條相容/設計釘選綠;腳本與結果見 broadcast-run01 報告之證據夾.broadcast-run02(未提供鉤子時一律剝除):對 run01 定稿之 src 跑 run02 之測試檔(35 條)3 條紅(未提供+含鍵、未提供+含鍵+循環參照、API 版本錯置)、32 條綠(含「不含鍵者原物件交付、同步回應」釘選);伺服端變異 15 點——新增 N-M1(未提供時不剝除)、N-M2(就地改動原物件)、N-M3(不含鍵亦取副本)、N-M4(以值之真偽判斷)、N-M5(淺拷貝)、N-M6(含鍵仍交原物件),及沿用 S-M1/2/3/4/5/8/11/13,14 點真變異全被抓到,S-M12 等價變異存活如預期;證據見 broadcast-run02 報告之證據夾.

### R12 離線時先清除該 clientId 之佇列,才發出 clientLeave/clientChange(2026-10-24 broadcast-run03)

- 起因:w-serv-webdata 於 `clientLeave` 解除 clientId 與身分之綁定;修前離線(在線逾時)時 `clientLeave` 先發出、佇列由 1 秒修剪計時器於最多 1 秒後才刪,期間他人以同一 clientId 重新綁定並輪詢即取得離線者遺留之廣播(`broadcast` 於離線後、修剪前亦仍推入該佇列).
- 規則:凡使 clientId 離開之路徑,**先**刪除該 clientId 之佇列與訊息,**後**發出 `clientLeave`/`clientChange`;故 `clientLeave` 發出時離線前之廣播已不在任何佇列(`getMessages()` 無該離線前之佇列),其後(含於 `clientLeave` 監聽內)以同一 clientId 輪詢者由 `poll()` 建立新的空佇列,離線後、重新輪詢前之 `broadcast` 亦不進入舊佇列.離線前未取走之廣播即丟棄(至多一次,L3 不變).**精確保證的是「離線偵測當下」而非「clientLeave 派發當下」**:事件經 `Ge` 脫勾約 1ms 派發,若同一 clientId 於此 1ms 內已重新輪詢,`getMessages()` 所見為該次重新進入之新佇列(僅含離線後之廣播);JSDoc 與 README 已載(外審 sol#1 後修正措辭;此時 `hasClient(clientId)` 已為 `true`,據以解除綁定者須先確認,R11-10).1 秒修剪計時器保留為保底(計時器數量與停止語意不變).
- 離開路徑全集(盤點:`grep -n "eeEmit('clientLeave'\|eeEmit.final('clientLeave'\|broadcastMessages" src/*.mjs`):①在線逾時——`ea` 之 `leave` 訊息,`Sv:184` 先 `broadcastMessages.delete(key)`,`:185` 才 `eeEmit('clientLeave')`、`:187` `eeEmit('clientChange')`(已套);②停止補發——`clearBroadcast` 內 `Sv:475` 先 `broadcastMessages = new Map()`,`:483`、`:484` 才 `eeEmit.final`(已套);③前端停止/關閉分頁——伺服端無訊號,歸①;④同一 clientId 離線後再輪詢——視為新進入(`poll()` 建新佇列、`ea.trigger` 再發 clientEnter),不屬離開路徑;⑤`verifyPolling` 在途時離線——其間無人重新進入者,放行後之 `poll()` 於放行時才取用佇列,同④(得新空佇列;已由測試「驗證在途跨離線」釘選);其間已重新進入者拒絕(R11-9).前端無離開事件(T1).停止補發之 `clientLeave` 發出時佇列同樣已清空,但停止為終態,不適用「其後輪詢得新空佇列」(外審 sol#5 後修正文件措辭).
- 順序之可觀察性:本套件事件經 `Ge` 以 1ms timer 脫勾派發,故「同步段內先刪後 `eeEmit`」與「同步段內先 `eeEmit` 後刪」不可區分(等價變異,測試不抓);**可抓的是**「刪除晚於派發」(修前行為、延後 timer 刪除).程式採「先刪後 `eeEmit`」使順序不依賴脫勾時間.
- 不涵蓋:clientId 之歸屬檢查(由 `verifyPolling` 負責,R11-⑤);離線期間使用端自行持有之資料.
- 站點行號說明:R01–R12 之行號於 2026-12-24 全部重取,其後以 `grep -n` 重定位為準.
- 測試:`test/unit-server-leave-queue.test.mjs`(15 案:在線逾時離線〔2026-12-24 起為假時鐘;未注入/注入 verifyPolling 各 6 案:離線者與持續輪詢者、clientLeave 監聽內探測+輪詢、監聽返回後(setImmediate)探測+輪詢、離線後 100ms 廣播再輪詢(d:離線後、重新輪詢前之廣播不進舊佇列)、離線後重新輪詢之新佇列與廣播、持續輪詢者依序收全部廣播〕12;注入組另 1 案:驗證在途跨離線(e);clientLeave 派發前已重新輪詢者之 `getClients()` 與 `hasClient()` 1〔假時鐘〕;停止補發 1;停止案以 waitFor 等 clientEnter/補發,不用固定 delay).假時鐘下離線恆於首輪後 10050ms 偵測到,落在第 10、11 次修剪之間,修前行為必然重現,故不再需要錯開修剪相位之等待(原以真實時間執行時,首輪前延後 500ms 才穩定重現).變異驗證 6 點(對當時之 14 案):M1 不刪(=修前)連 3 次皆 7 條紅(a、c、d 各 2 組 + e)、M2 延後 20ms 刪 7 條紅、M4 清全部 4 條紅、M6 停止路徑延後清 1 條紅,皆被抓到;M3 同步段內事件後刪、M5 停止路徑清空移回原位為等價變異,存活如預期(14/14 綠);現行碼新測試連跑 2 次 14/14,全套連跑 3 次皆 145 passing;證據見 broadcast-run03 報告.

### R13 計時器相關函數提供觀察回調 `opt.onTrace`,測試以事件同步、不以時間同步(2026-10-29 主控任務 20261029050859 之 tm-broadcast;全規格見主控之 dspec 規格〈計時器相關函數之觀察回調與測試〉P1~P7,本節只記本套件之落地,不重述規格)

- 緣由:輪詢、在線偵測、修剪與 1ms 脫勾派發皆由計時器驅動,以「等 N 毫秒後斷言」同步者於負載下計時器延遲而偶發失敗(經驗 E11:`timePolling 30`、200ms 內至少 2 則 error,平行跑第 4 次只得 1 則).
- 規則:
  1. 兩端建構子皆收 `opt.onTrace`(選用,JSDoc 列舉事件),事件為凍結之 `{ type, ... }`、欄位皆原始值、不帶接收者呼叫、回調拋錯與回傳 rejection 皆忽略、回傳值不用;未給或非函數時不組事件物件(`getTrace` 回 null,各站點 `if (trace)`);以 `rd('onTrace', null, isfun, …)` 讀取後才交給 `getTrace`,給了非函數或讀取拋錯者 `opt.debug` 時提示一次(2026-12-24);**單一擁有者** `wsemi/src/getTrace.mjs`,本套件不自寫等價實作.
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
| S1 | 原 `genEeEmit.mjs:49` `report` | 本套件自發 error 且無 error 監聽者(伺服端 `failPoll`/`verifyPolling` 拒絕與拋錯/輪詢處理失敗;前端 `failPolling`) | 屬實,已套(`report(...,'error')`,`genEeEmit.mjs:105`) |
| S2 | 原 `genEeEmit.mjs:60-66` | 停止後之監聽器拋錯(含補發事件) | 屬實,已套(`reportListener`,`:70`) |
| S3 | wsemi `evEmit.mjs:96`(經 `evEmitDelay`) | 監聽器拋錯且無 error 監聽者(停止前) | 屬實(wsemi 輸出原值),已套:funEmit 攔截(`:70`) |
| S4 | wsemi `evEmit.mjs:96`(`name==='error'`) | error 監聽器自身拋錯 | 屬實,已套(同 S3) |
| S5 | wsemi `evEmit.mjs:101` | 通報時 error 監聽器亦拋錯(輸出兩個原值) | 屬實,已套(`:82`) |
| S6 | `WServBroadcastServer.mjs:120` | 建構提示(固定字串,無外來值) | **不屬實**(無值外洩);仍改經 `diag`(預設輸出不變,使 `funLog` 取得全部診斷輸出) |
| S7 | 前端 `src` | 無 `console.*` | 不適用 |
| S8 | README、JSDoc 範例、`scl.mjs`、`srv.mjs`、`web.html`、`test/**` 之 `console.log` | 使用端範例碼/測試輔助,非套件輸出 | 不改;README 加註 error 事件內容不遮罩 |
| S9 | 套件外:通訊物件(w-conver-hapi)自身之輸出 | 本套件不控 | 範圍外 |
| S10 | 依賴 wsemi `alive.mjs:218` `console.log('trigger need key')` | 固定字串,無值;只在 key 非有效字串時,本套件於 `ea.trigger` 之前已拒絕非字串/空 clientId(R02) | 不屬實(無值且不可達) |
| S11 | `WServBroadcastServer.mjs:525-527` | 啟動提示:未給 `verifyPolling`(含拼錯鍵名)時,於建構之全部步驟完成後恰輸出一則,label 為 `[w-serv-broadcast] no verification is set, anyone who can connect can use this service; set opt.verifyPolling to require it`,摘要 `{ fn: 'w-serv-broadcast', reason: 'noVerifyPolling' }`,預設走 `console.warn`;不受 `opt.debug`、`opt.logDetail` 影響,行為仍為放行(D4) | 固定字串、無外來值;已套(2026-12-24).摘要鍵名同 `getOptReader` 交給 funLog 者,使用端可用同一個鍵篩選 |
| S12 | `opt.debug` 之提示(wsemi `getOptReader` 自行輸出) | 只含鍵名與種類描述,不含值;有有效之 `funLog` 時交給它,否則 `console.warn`;同一鍵每行程只提示一次 | 不經 `diag`(由 wsemi 擁有);本套件只宣告 `OPT_KEYS` |

- 不涵蓋(待裁示,見報告):①`error` **事件**之 `err`(使用端監聽者取得之內容)是否依 D3 經 `diag.err` 遮罩——本輪不改(會改變 `err` 身分,既有契約與測試釘選原值);②wsemi `evEmit` 提供診斷輸出注入點(`funReport`/`diag`)後,本套件之攔截可移除(`genEeEmit.mjs:funEmitOf`),本輪不動 wsemi,列入報告待裁示,由主控決定是否對 wsemi 提建議.
- 測試:`test/unit-diag-output.test.mjs`(40 案)、`test/unit-listener-error.test.mjs`(2 案斷言由 wsemi 字樣改為本套件標籤).變異 13 項見報告.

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
| C8 | `Cl` `trace('result', error)`(`tick` 之 `catch`) | `failPolling`、`execIng = false`(收尾須執行) | 已由 `eeEmit` 閘門涵蓋;收尾不可略過 | 已套;不得早退;測試釘住(execute 同步拋錯) |
| C9 | `Cl` `trace('start')` | `return` | 否 | 不適用(首輪前停止由 R15 之 `clearTimeout(tFirst)` 與測試涵蓋) |
| G1 | `Ge` `trace('report', via:'console')`(`reportListener` 之停止後/error 監聽器/無監聽者路徑) | `return` | 否 | 不適用 |
| G2 | `Ge` `trace('report', error 監聽器拋錯, via:'console')` | 緊接通知原事件之 `report`(via:'event') | 否(契約) | 不適用:同一次派發之 `report` 於停止後照常通知(JSDoc 明載) |
| G3 | `Ge` `trace('report', via:'event')` | 無 | 否 | 不適用 |
| G4 | `Ge` `trace('report', src:'error', via:'console')` | `return false` | 否 | 不適用 |
| G5 | `Ge` `trace('deliver')` | `reportListener`(於呼叫當下判斷 `isCleared()`) | 已涵蓋 | 已套:停止於 deliver 回調內者通報改走診斷輸出(via:'console'),不發 error 事件;測試釘住 |
| G6 | `Ge` `trace('report', 'internal error')` | `return false` | 否 | 不適用 |
| G7 | `Ge` `trace('emit')`(`eeEmit`) | 無(事件已排定,派發當下受閘門) | 否 | 不適用 |
| G8 | `Ge` `trace('emit', final)`(`eeEmit.final`) | 無 | 否 | 不適用 |
| S1 | `Sv` `trace('alive')`(轉交 wsemi alive 之 enter/leave/tick/stop) | wsemi alive 續行 `evEmit('message')` → 本套件 message 監聽:`broadcastMessages.delete`、`delivered` 查寫、`eeEmit` | 已涵蓋 | 已套:停止後 `broadcastMessages` 為新 Map、`delivered` 已清、`eeEmit` 受閘門;alive 自身之停止判斷在 wsemi(`alive.mjs` 之 `cleared`);測試釘住 enter 與 leave |
| S2 | `Sv` `trace('stop')` | 無 | 否 | 不適用 |
| S3 | `Sv` `trace('prune')` | `noticeFull()` → `eeEmit('error')`(滿額之彙總,R17) | 已由 `eeEmit` 閘門涵蓋 | 已套(2026-12-24;原為計時器回呼末行);測試釘住(回調內停止後不再修剪、不發彙總) |

  全集 20 處:須判而本輪新套 2(C2、C4)、已由閘門涵蓋而已套 7(C5、C6、C7、C8、G5、S1、S3)、不適用 11(C1、C3、C9、G1、G2、G3、G4、G6、G7、G8、S2);未套 0.伺服端無同形缺陷(S1~S3 皆無需新增判斷).
- 不涵蓋:wsemi `alive` 內部於其 trace 之後之處理(其自身以 `cleared` 判斷,屬 wsemi);`onTrace` 回調內呼叫 `mock.timers.tick` 使 `tick` 重入之病態情形(`execIng` 先於 `trace('tick')` 設為 true 之既有順序不動,保持不重入).
- 測試:`test/unit-client-stop-in-trace.test.mjs`(18 案:tick 回調內停止 6〔未給/sync/async `getToken` × 首輪/第 2 輪〕、request 回調內停止 6〔同〕、result 回調內停止 4〔合格/不合協定/reject/同步拋錯〕、deliver 回調內停止 1、未停止之對照 1)、`test/unit-server-stop-in-trace.test.mjs`(3 案:alive enter、alive leave、prune;彙總者見 `test/unit-server-max-clients.test.mjs`).以事件同步,否定斷言之觀察窗為 `setImmediate` 加兩個計時器階段(停止後本應不發生之動作皆排定在先).修前紅(新案對修前 src):12 failing(tick 6、request 6),其餘 9 案綠於修前(釘住既有閘門).變異:`mutcheck` 4 項(改動行)+ 自訂 6 項,見報告.

### R17 遠端能使之增加之狀態皆有上限(2026-12-24,排程第 1499 項)

- 規則:伺服端因輪詢而留存或佔用者,每一種皆須有上限或時限(在線者與其佇列有上限,等待驗證者只有時限,B9);達上限即以固定訊息拒絕、不建立任何狀態,已在線者不受影響.新增任何隨輪詢增加之狀態時,須先於下表補一列.
- 站點全集(盤點:`grep -n "new Map(\|new Set(\|alive(\|pmTimeout(\|remember(" src/*.mjs`,命中 13 處:伺服端程式碼 8〔`:141`、`:149`、`:173`、`:202`、`:222`、`:357`、`:475`、`:507`;`:507` 之 Set 為修剪時之暫存、不留存〕與 JSDoc 1、`genDiag.mjs` 2〔`book` 即遮罩清單,另 1 為註解〕、前端 2〔自己所得之 token 與其時限,非遠端〕;逐一對應下表):

| # | 狀態 | 上限 | 站點 | 判準 |
|---|---|---|---|---|
| B1 | 在線身分(`ea`、`delivered`) | `opt.maxClients`,預設 10000;每項只含 clientId | `Sv:137`、`:238-240`、`:351`、`:397` | 已套;與佇列同時建立、同時移除,故以佇列數判斷 |
| B2 | 佇列數(`broadcastMessages`) | 同 B1;每個佇列除訊息外只有固定大小之隨機識別與批數 | 同 B1、`Sv:33-35` | 已套;前端所給之記號只作比較、不留存(R18-5) |
| B3 | clientId 長度 | 128 字(固定) | `src/checkClientId.mjs`、`Sv:338` | 已套(R02) |
| B4 | token 長度 | 16384 字(固定) | `Sv:26`、`:345` | 已套(R02);依據:Node 之請求標頭總量預設上限為 16 KB,同一 token 若亦放在標頭,超過者本來就送不出去 |
| B5 | 遮罩清單 | 64 個 token,各受 B4 限制 | `src/genDiag.mjs` 之 `TOKEN_MAX` | 已套(R14-3) |
| B6 | 在途之驗證 | 每筆至多 `opt.checkTimeoutMs`,預設 10000ms | `Sv:134`、`:202`、`:222-228` | 已套(R11-8) |
| B7 | error 事件(滿額而被拒者) | 彙總,兩則至少相隔 60 次修剪(每次 1 秒) | `Sv:242-261`、`:520` | 已套(見下) |
| B8 | 佇列則數 | 不設 | `Sv:427-442` | 刻意不套:訊息本體各佇列共用同一份,佇列只含在線期限內尚未取走之廣播,其則數由部署方呼叫 `broadcast` 之次數決定,遠端無從增加 |
| B9 | 在途驗證之筆數 | 不設 | `Sv:202` | 刻意不套:在途驗證由時限結束(B6),其筆數不受連線數限制,由部署方以通訊層之限流與訊息大小上限控制;`checkTimeoutMs` 越大,同時留存者越多(JSDoc、README〈Limits〉已載) |

- 名額:新 clientId 而佇列數已達上限者回 `[sys:polling] too many clients`;查兩次——呼叫鉤子之前(滿額時不必呼叫)與放行之後、建立狀態之前(驗證期間可能已滿).以驗證放行者計,在途之驗證不占名額;離線後名額即釋出.
- 預設 10000 之依據(2026-12-24 改為實測;原為推論):在線數達上限時之成本,取決於在線偵測於每次進出如何取得在線數——以計數器維護者,全部進入之合計在 1 秒以內,預設值可用;逐次重數者之成本隨在線數之平方增加,不可用於此上限.故本套件之 wsemi 下限須為以計數器維護在線數之版本,此為發布之前置條件(見 `sgud/state/state.md`).
- 滿額之通知不逐次發出:`nRejected` 計次,由既有之 1 秒修剪計時器於 `trace('prune')` 之後彙總為 `{ msg: '[sys:polling] too many clients', err: { maxClients, rejected } }`(`rejected` 為上次通知後被拒之輪詢次數).首次於下一次修剪,其後至少隔 60 次;無被拒者不發;以修剪次數計,不讀時鐘.停止後由 `eeEmit` 之閘門略過(R16-S3).
- 測試:`test/unit-server-max-clients.test.mjs`(名額、釋出、鉤子前後各查一次、驗證結果先於第二次之名額、跨離線後以當下是否在線為準、同一新前端兩筆在途、判斷順序、預設值之邊界、大於預設之值、彙總之首次與間隔、停止、無 error 監聽者)、`test/unit-server-verify-polling.test.mjs`(時限、token 長度)、`test/unit-server-polling-input.test.mjs`(clientId 長度、data 只含 clientId)、`test/unit-diag-output.test.mjs`(被拒之 token 不進遮罩清單、清單至多 64 個).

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
- 盤點:`grep -n "genQueue(\|getMark(\|takeMark(\|'mark'\|'missed'\|hasClient" src/*.mjs`
- 站點:伺服端——`genQueue` `Sv:33-35`、`getMark` `:39-41`、`hasClient` `:233-235`(掛載 `:497`)、讀取記號 `:361`、建立佇列 `:274`、取走前之比對 `:279`、批數 `:283-285`、告知 `:288-293`;前端——所知之記號 `Cl:176`、`takeMark` `:179-195`(呼叫 `:309`)、輸入 `:239`、`:249`、派發 `:324-326`.全部已套.
- 刻意不套:①以 `open` 兼表遺失——自行重試而成功者未曾斷線,發 `open` 為不實,且 `open` 於沒有遺失時亦發出;②重送遺失之廣播(保存已取走者直到前端確認)——改變「至多一次」之契約,須另設留存上限(R17),不在本套件之定位;③告知遺失之則數或內容——佇列重建後伺服端已無從得知.
- 測試:`test/unit-server-mark.test.mjs`(協定逐項、兩筆在途以相反次序處理、鉤子改動輸入、不留存)、`test/unit-client-missed.test.mjs`(記號之帶出與記下、次序、不合之則、停止)、`test/unit-missed-link.test.mjs`(兩端以記憶體內通道相連而假時鐘:離線逾時、重建、回覆與告知之回覆遺失、連續多次遺失而每次皆含訊息、首次回覆遺失、兩向相容、伺服端由舊換新)、`test/api-broadcast-missed.test.mjs`(真 w-conver-hapi:以轉送器切斷一次與連續兩次回應、同一埠重建而兩個前端各一次)、`test/unit-server-has-client.test.mjs`.

### 跨套件規格〈服務端之檢測原則〉D1–D6 對照(2026-12-24)

| 條 | 內容 | 結果 | 依據 |
|---|---|---|---|
| D1 | 檢查函數之結果恰為 `true` 才放行;非同步者須有時限;文件寫明時限對同步函數無效 | 符合 | R11-1、R11-8;JSDoc `Sv:53`、README〈Identity verification〉 |
| D2 | 每條自訂路由須宣告誰能使用 | 不適用 | 本套件不收自訂路由,只處理單一函數名 `[sys:polling]`(R09),其能否使用由 `verifyPolling` 決定 |
| D3 | 驗證之前不讀取、不解壓、不解析本體 | 不適用於本層 | 本體由通訊物件讀取,本套件收到者已為解析後之輸入;本層所及者為驗證前不建立任何狀態(R11-3) |
| D4 | 未給驗證函數時沿用放行並於啟動時明顯提示;給錯者拒絕啟動 | 符合 | R14-S11、R11-7 |
| D5 | 單一錯誤出口,對外只回固定訊息;皆須有回覆 | 符合 | 回前端者只有 `Sv:191-195` 與 `:306` 之固定訊息;細節只經 error 事件或診斷輸出;處理失敗、逾時、停止當下已收到者皆有回覆(R07、R11-6).停止後才到者由通訊服務回應(L8) |
| D6 | 測試以實際路由對照權限表 | 不適用(無路由表);同旨之測試已有 | `unit-server-polling-input`(只回應 `[sys:polling]`)、`unit-server-verify-polling`(未授權者一律被拒) |

## 2. 已知限制(刻意不修或範圍外)

- L1 停止時有輪詢在途而通訊物件不支援 opt.signal(WConverhpClient ≤ 2.1.7、或包裝 execute 而只轉交 3 個參數者):該請求照常完成或重試並發其自身 error,行程待其結束;本套件只丟棄其結果(R01;已載 JSDoc).生產堆疊之通訊物件由 w-serv-hapi 建立,其升至 w-conver-hapi ≥ 2.1.8 後 R10 才在生產堆疊生效.(原載「通訊物件仍重試並發其自身 error,本套件無法中止(execute 無中止介面;裁決 Q8)」,2026-10-13 依 w-conver-hapi 2.1.8 改寫,見 R10.)
- L2 監聽器內停止時,同一次派發之其餘監聽器仍收到(與 DOM 相同,不包裝監聽器;已載 JSDoc).
- L3 傳遞為至多一次:兩次成功輪詢間隔 ≥ 10 秒即被逐出並丟佇列;回覆失敗(含不可序列化之 data)即同批遺失(裁決 Q9、Q10 只做 F-1,已載 JSDoc).不補送,前端由 `missed` 事件得知(R18).
- L4 async 監聽器之 reject 不被攔截(JSDoc 已載).
- L5 輪詢請求懸置時依通訊物件逾時(WConverhpClient 預設每次 5 分鐘、重試 3 次)才失敗.
- L6 契約外輸入:無 catch 之 thenable(同輪先 error 後 open);Node 原生 EventEmitter 於有 error 監聽者時行為同 eventemitter3,無監聽者時經 R01 之 console.error 不再拋 ERR_UNHANDLED_ERROR;通訊物件之 abort 監聽拋錯(Node 行程以 uncaughtException 結束)或每次呼叫所掛之監聽不移除(長壽 signal 上逐輪累積)——R10 之要求,只寫文件;建構途中經通訊物件之 setter 同步呼叫 clearBroadcast(計時器照建且回呼無 `cleared` 守門,家族內不可達).
- L7 停止時伺服端正於驗證(verifyConn)或接收本體中:前端中止使連線關閉,伺服端之通訊物件(WConverhpServer)記一則其自身之 error「receive payload error: closed before receive」(與使用者關閉分頁同;w-conver-hapi 之既定設計,其測試 `node_modules/w-conver-hapi/test/api-abortDuringAdmit.test.mjs:104`);非本套件之事件,JSDoc 不載(裁決 Q4).
- L8 伺服端停止後才到之輪詢(監聽已移除):同一事件物件上無其他 execute 監聽者,由通訊服務立即拒絕(no listener);另有不回應 `[sys:polling]` 之監聽者,懸置至前端每次嘗試之逾時(w-conver-hapi 刻意不代為終結).停止當下已收到者皆有回覆(R07).只文件化於 `Sv:59`(裁決 Q6;不重提 K8).
- L9 鉤子(opt.verifyPolling)之時限(R11-8)對同步執行之鉤子無效:JavaScript 無法中斷執行中之同步函數,其回傳 `true` 者照常放行(JSDoc、README 已載).(原載「鉤子不內建逾時」,2026-12-24 已設時限;鉤子在途時停止者亦改為立即回覆,R07.)
- L10 拒絕不限流:每次被拒絕發一則 error 事件,匿名者可使 error 事件數量等於其輪詢數(量級同通訊層 verifyConn 拒絕之路徑);因滿額而被拒者不逐次發出(R17-B7);限流不在本套件(審計 webdata-inv01 4.8).
- L13(已根除,2026-12-24,R11-9)驗證在途期間 clientId 改由他人綁定:A 之輪詢驗證在途期間 A 離線、`clientLeave` 解除綁定、B 重用同一 clientId 並累積佇列,A 之驗證其後放行者原會取走 B 之佇列,現拒絕.仍由使用端負責者(R11-10):鉤子內歸屬之檢查與綁定之間不得有等待;呼叫鉤子時尚未在線之 clientId,其歸屬只由鉤子之綁定保證.
- L12 提供 verifyPolling 時輪詢之回覆為非同步(鉤子結算後),同一事件物件上於本套件之後註冊、且對 `[sys:polling]` **同步**回應之監聽(例如 w-serv-webdata 資料通道之 `execFun`:無 `__sysToken__` 回 `invalid token`、有 token 而無 `__sysInputArgs__` 回 `invalid input`,見 `w-serv-webdata/src/WServWebdataServerExec.mjs:264-285`)會先結算該請求,輪詢失敗(前端每輪發 error);未提供鉤子時本套件同步先結算,僅註冊順序決定(R09).已由 `test/unit-server-verify-polling.test.mjs`「與其後註冊且對[sys:polling]同步回應之監聽並存時」釘選,JSDoc(`Sv:53`)與 README Upgrade Notes 已載.**改 w-serv-webdata 時須讓其資料通道略過 `[sys:polling]`(不回應)**——本輪不改該套件.
- L14(已根除,2026-12-25,R11 之前端取得 token 之時限)前端 `opt.getToken` 原沒有時限:其回傳之 Promise 永不結算者,該前端不再輪詢且不發 error.現逾時即該輪失敗而下一輪重新呼叫.仍屬限制者:取得 token 期間不發出輪詢,歷時達伺服端之在線逾時者會被判為離線;時限對同步執行者無效.
- L11 未注入 opt.verifyPolling 時任何能通過通訊層者皆可輪詢(預設為放行,啟動時提示一則〔R14-S11〕,JSDoc「身分驗證責任」與 README 已載);前端 opt.getToken 之 token 隨每次輪詢明文送出,傳輸安全由使用端與通訊層負責.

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

## 5. 測試對照

| 測試檔 | 層 | 規則 | 案數 |
|---|---|---|---|
| `test/broadcast.test.mjs` | api(真 w-conver-hapi,`listen(0)` 取空埠;檔名未帶層級前綴) | R01、R02 之正常路徑 | 1 |
| `test/unit-client-first-poll.test.mjs` | unit(含假時鐘) | R15(首輪立即、時點、不重入、首輪前停止、無計時器警告)、R07 | 6 |
| `test/unit-client-construct.test.mjs` | unit(部分假時鐘) | R04(含 opt 本身、opt.debug)、R05、R02(clientId 長度與提示)、R13-1(onTrace 給錯之提示)、R01(進度回呼) | 21 |
| `test/unit-client-abort.test.mjs` | unit | R10(U-1~U-3) | 3 |
| `test/unit-client-abort-noac.test.mjs` | unit(子行程) | R04、R10(U-4') | 1 |
| `test/unit-client-response.test.mjs` | unit | R02、R06 | 7 |
| `test/unit-client-clear.test.mjs` | unit | R01、R07 | 9 |
| `test/unit-server-construct.test.mjs` | unit | R04(含 opt 本身、opt.debug、讀取順序)、R13-1(onTrace 給錯之提示)、R08(重建) | 15 |
| `test/unit-server-polling-input.test.mjs` | unit | R02(clientId 長度)、R03、R09、R11-3(未注入者不讀其他欄位)、R11-4(data 只含 clientId) | 10 |
| `test/unit-server-clear.test.mjs` | unit | R01、R07(含驗證在途之停止) | 17 |
| `test/unit-server-max-clients.test.mjs` | unit(假時鐘) | R17(名額、彙總通知)、R16(prune 回調內停止) | 18 |
| `test/unit-listener-error.test.mjs` | unit | R01(拋錯隔離、error 形狀、Q2) | 17 |
| `test/api-broadcast-polling.test.mjs` | api(真 w-conver-hapi,每案 `listen(0)` 取空埠,各案循序) | R01、R02、R09(describe「api broadcast polling」4 案);R10、L1(describe「api client stop」A-1~A-8,前端於子行程) | 12 |
| `test/unit-server-verify-polling.test.mjs` | unit(時限與在線期限為假時鐘) | R11(伺服端 verifyPolling、時限、data)、R11-9(驗證期間重新進入)、R02(token 長度)、R04(建構)、R07(停止) | 53 |
| `test/unit-client-get-token.test.mjs` | unit | R11(前端 getToken)、R04、R06、R10(signal) | 12 |
| `test/unit-client-token-timeout.test.mjs` | unit(6 案為假時鐘) | R11(前端取得 token 之時限)、R05、R07(停止時清除計時器)、R14-3(逾時後之 token 仍遮罩) | 9 |
| `test/unit-server-mark.test.mjs` | unit(離線者為假時鐘) | R18(記號協定)、R11-3(取自同一份複本) | 13 |
| `test/unit-client-missed.test.mjs` | unit | R18(前端之記號與 missed)、R01(停止閘門)、R13(result 之 msgs) | 10 |
| `test/unit-missed-link.test.mjs` | unit(假時鐘;兩端以記憶體內通道相連) | R18(離線逾時、重建、回覆遺失、兩向相容、由舊換新) | 10 |
| `test/unit-server-has-client.test.mjs` | unit(離線者為假時鐘) | R18-8(hasClient)、R17-B1 | 4 |
| `test/api-broadcast-missed.test.mjs` | api(真 w-conver-hapi,每案 `listen(0)` 取空埠,各案循序) | R18 端到端(切斷回應、同一埠重建) | 3 |
| `test/api-broadcast-verify-polling.test.mjs` | api(真 w-conver-hapi,每案 `listen(0)` 取空埠,各案循序) | R11 端到端(含伺服端未提供鉤子而前端有 getToken) | 4 |
| `test/unit-server-leave-queue.test.mjs` | unit(離線情境為假時鐘) | R12(離線時先清佇列再發 clientLeave)、R07(停止補發)、R11(注入組:驗證在途跨離線;R11-10 之 hasClient 與 getClients 確認) | 15 |
| `test/unit-trace-client.test.mjs` | unit | R13(前端 `opt.onTrace`:事件內容與順序、凍結/無接收者/原始值、P3/P4 五種回調) | 12 |
| `test/unit-trace-server.test.mjs` | unit(含假時鐘) | R13(伺服端 `opt.onTrace`:alive 轉交、prune、補發與 stop、凍結/無接收者/原始值、P3/P4 五種回調) | 9 |
| `test/unit-diag-output.test.mjs` | unit | R14(預設只輸出標籤與安全摘要:伺服端 7 路徑+內部失敗 1、前端 5 路徑;有 error 監聽者時不輸出且 `err` 原值;`logDetail`/`funLog`/`noDetail`/funLog 拋錯;token 遮罩(含未注入鉤子者、驗證期間另有多個不同 token 者)與清單之上限;建構提示;啟動提示 4 案;`logDetail`/`funLog` 給錯取預設與 `opt.debug` 提示 8 案) | 40 |
| `test/unit-client-stop-in-trace.test.mjs` | unit | R16(前端 `onTrace` 回調內停止:tick/request 各 6 案〔未給/sync/async getToken × 首輪/第 2 輪〕、result 4 案、deliver 1 案、未停止對照 1 案) | 18 |
| `test/unit-server-stop-in-trace.test.mjs` | unit(含假時鐘) | R16(伺服端 alive enter/leave、prune 回調內停止) | 3 |
| `test/tools/helpers.mjs` | 共用工具(非測試;`advance` 為假時鐘逐毫秒推進、`drive` 推進假時鐘直到指定之流程結束、`genBadFuns`/`genBadOpts` 等為敵意輸入之產生器) | — | — |
| `test/tools/tracer.mjs` | 共用工具(非測試;`genTracer` 記錄 `onTrace` 事件並提供 `wait(cond, n, from)`) | R13 | — |
| `test/tools/serverReady.mjs` | 共用工具(非測試;`waitServerReady` 等真 WConverhpServer 之 `ready`,啟動失敗即拋錯並帶出原因) | R13 | — |
| `test/tools/loadTrial.mjs`、`loadPreload.mjs` | 負載試驗執行器(非測試;複製自 wsemi `test/tools/`,不跨套件引用路徑) | R13(P7) | — |
| `test/tools/childClientStop.mjs` | 子行程工具(非測試;真 WConverhpClient + 本套件前端,停止後不呼叫 process.exit) | R10 | — |

執行:`npm test`(`mocha --parallel "test/*.test.mjs" --timeout 180000`),2026-10-13 run02 後 73 passing;2026-10-13 夜(主控任務 20261013214634 之 run02)後 85 passing;2026-10-23 broadcast-run01 後 127 passing(85 + 新增 42);2026-10-24 broadcast-run02 後 131 passing(85 + 新增 46);2026-10-24 broadcast-run03 後 145 passing(131 + 新增 14);2026-12-20 bc1409 後 199 passing(193 + 新增 6);2026-12-21 bc1424 後 220 passing(199 + 新增 21);2026-12-24 第一輪後 277 passing,第二輪後共 302 案(改動之測試檔逐檔跑過,全套未重跑);2026-12-25 後 349 passing(新增 46,逐檔依序執行);單檔:`npx mocha --no-parallel <檔> --timeout 180000`.
