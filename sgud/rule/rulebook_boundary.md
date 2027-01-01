# 規則帳本:協定邊界、參數、身分與上限

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

### R02 協定邊界雙向驗證

- 規則:前端驗回應——須為陣列且元素皆為具字串 mode 之物件,否則整包以輪詢失敗通知(err 為回應原值),不發 openOnce/open,該輪只通知一次 `result`;逐一以索引檢查而不用 `every`、`some` 等會跳過空洞者,故含空洞之陣列亦不合(2026-12-28,sb1767);只派 mode 為 broadcast 者,mode 為 mark 者為記號之告知(R18),其他 mode 略過(向前相容).伺服端驗請求——①clientId 須為長度 1 至 128 之原始字串(不裁切、不限字元種類),否則只 `pm.reject('[sys:polling] invalid clientId')`;②輸入之 `__sysToken__` 為字串且長度大於 16384 者只 `pm.reject('[sys:polling] invalid token')`(不論有無鉤子;非字串者交鉤子判斷).兩者皆不發事件、不寫佇列、不交給在線偵測、不呼叫鉤子、不記入遮罩清單.clientId 之判定兩端共用 `src/checkClientId.mjs`(單一定義):前端之通訊物件所帶 clientId 不合者視為未給而隨機產生,不送出必被拒之值;給了而不合者 `opt.debug` 恰為 `true` 時提示一次,全文 `[w-serv-broadcast WServBroadcastClient] invalid instWConverClient.clientId: must be a string of 1 to 128 characters, using default a random value`(不含值;以 wsemi `getOptReader` 之 `name` 讀取);該屬性讀取即拋錯者亦視為未給,故以存取器交給讀取器,不於讀取器外先讀(2026-12-28,sb1767).兩個長度皆以字串之 `length` 計,即 UTF-16 碼元數,非位元組數亦非可見字數(一個表情符號多為 2 以上);文件寫「UTF-16 code units」,提示原文之 `characters` 不改(2026-12-30,bc1871).輸入之 `mark` 不檢查其值:只作相等比較而不留存,非字串者視同未帶(R18).
- 盤點:`grep -n "isValidRes(\|checkClientId(\|, checkClientId,\|> TOKEN_LEN_MAX" src/*.mjs`(命中 5 處:前端 2、伺服端 2、定義 1).
- 站點:`Cl:159-169`(定義)、`:329`(已套)、`Cl:130-143`(前端之 clientId,已套);`Sv:366-369`(clientId)、`:372-376`(token 長度)(已套;皆先於名額與鉤子).
- 測試:`test/unit-client-response.test.mjs`、`test/unit-server-polling-input.test.mjs`(128／129,含中文字)、`test/unit-client-construct.test.mjs`(前端之 128／129,含中文字;不合者之提示)、`test/unit-server-verify-polling.test.mjs`(token 16384／16385,有無鉤子,含中文字)、`test/api-broadcast-polling.test.mjs`.

### R03 以遠端可控字串為鍵之字典用 Map

- 規則:以 clientId 等前端可控之值為鍵者用 Map(只需成員與否者用 Set),不用一般物件與 lodash get/set 之路徑語意;對外回傳一般物件時以 `Object.fromEntries` 建立(任意鍵皆為自有屬性).
- 盤點:`grep -n "broadcastMessages\|delivered" src/WServBroadcastServer.mjs`
- 站點:`broadcastMessages`(Map)`Sv:155`、`:191`、`:209`、`:265`、`:298-309`、`:467`、`:475`、`:504`、`:541-548`;`delivered`(Set,data 恆由 clientId 組成而不需留存)`Sv:168`、`:176`、`:179`、`:508-515`(皆已套).對照:`node_modules/wsemi/src/alive.mjs` 用無原型物件(已套).
- 測試:`test/unit-server-polling-input.test.mjs`.

### R04 建構先驗後配(原子化)

- 規則:順序為「檢查通訊物件會用到之全部方法 → 檢查 opt 與給錯即拋之選項 → (伺服端)送出前一實體尚未送達之補發(R08)→ 指派掛載屬性 → 註冊監聽 → 起計時器」,任一步拋錯皆不殘留計時器、監聽與掛載屬性;通訊物件與 opt 皆無效時先報通訊物件之錯(兩端同).伺服端檢查 emit/on/off,前端檢查 emit/on/execute 與執行環境之 AbortController(R10 所需;缺者以描述性錯誤 `AbortController is not available` 拋出,與其他檢查同形,裁決 Q1 方案 A').方法以 wsemi `isCallbackFun` 判定:async generator 函數(呼叫只得迭代器,本體不執行)與已撤銷之 Proxy 視為不可用.**通訊物件是否有效,看它有沒有所需之函數(含繼承而來),不看有沒有自有可列舉鍵**(2026-12-28,sb1767):wsemi `iseobj` 要求自有可列舉鍵,方法全在原型上之類別實例會被當成未給,故不合 `iseobj` 者另以 `src/checkEmitter.mjs`(兩端共用)判定,具該端所需函數之物件即為有效;函數型之值、`null`、讀取即拋錯者不收.伺服端看 emit、on、off,前端看 emit、on(execute 另有專屬訊息;前端不使用 off,缺者照收,同有自有鍵而缺 off 者).有自有可列舉鍵而缺方法者照舊拋 `is not an EventEmitter`.選項於入口依 `OPT_KEYS` 之序各讀一次:業務鍵在前,`logDetail`、`funLog` 在後,`debug` 最後(跨套件規格 V11);各鍵一律經 `rd` 之檢測讀取,不用只取值之 `rd.read`,使給錯者皆有 `opt.debug` 之提示.
- 盤點:`grep -n "throw new Error\|setInterval\|\.on('execute'\|instWConver\(Server\|Client\)\.[a-zA-Z]* =" src/*.mjs`
- 盤點(通訊物件之判定):`grep -n "iseobj(instWConver\|checkEmitter(instWConver" src/*.mjs`(命中 2 列,每端 1).
- 站點:前端檢查 `Cl:83-96`(AbortController 為 `:94-96`)、getToken 與 opt 本身 `:107`(R11)、AbortController 之建立 `:154`(不持有計時器或監聽)、指派 `:198`、計時器 `:404`(`tFirst`,首輪,R15)與 `:407`(已套);伺服端檢查 `Sv:139-141`(emit/on/off)、verifyPolling 與 opt 本身 `:145`(R11)、指派 `:528-532`、監聽 `:535`、計時器 `:538`(已套).
- 刻意不套:伺服端未給/非有效物件時改用 evem 建立不連線之實體(`Sv:133-136`;其提示於各選項皆檢測完後才輸出,`:161-163`,選項給錯而建構拋錯者不提示,2026-12-28;族內伺服端同型,w-serv-webdata 之 `sgud/rule/rulebook_diag.md` R2「站點」),已載於 JSDoc.
- 執行環境之最低版本(2026-12-30,bc1871;README〈Requirements〉、JSDoc `Cl:34`):Chrome 71、Edge 79、Firefox 78、Safari 與 iOS 16.4、Node.js 24.依「本套件與所用 wsemi 模組之語法、載入時即用到之內建物件」取最高者,不只看 AbortController;升級 wsemi 而其語法或 `engines` 有變時須重取.依據與取法見 `sgud/exp/experience_01_21.md` E17.
- 測試:`test/unit-client-construct.test.mjs`、`test/unit-server-construct.test.mjs`.

### R05 計時參數為 1 至計時器上限之整數,無效取預設

- 規則:使用端可給之計時參數一律以 wsemi `getOptReader` 之 `rd.int(鍵, 預設, { use: 'timer', min: 1 })` 讀取(收數字字串;0、小數、`'0x10'`、`Infinity`、大於 2147483647 者取預設,不夾值;跨套件規格 K3、K4);不用 `ispint`(收 `'0x10'`);協定上 timePolling 須明顯小於伺服端在線逾時 10 秒(JSDoc).
- 盤點:`grep -n "setInterval(\|setTimeout(\|rd.int(" src/*.mjs`.
- 站點:前端 `timePolling`(`Cl:128`)、`tokenTimeoutMs`(`Cl:124`,R11)、伺服端 `checkTimeoutMs`(`Sv:148`,R11)(已套);`Sv:538` 之計時器固定 1000(刻意不套:常數).`maxClients`(`Sv:151`)非計時參數,同以 `rd.int` 讀取,見 R17.
- 刻意不套:伺服端之在線逾時不開放為選項(如 `opt.timeAlive`),維持固定 10 秒並文件化(2026-10-13 run01 審計,裁決 Q9:無使用端需求;即 L3「只做 F-1」所未採之 F-6).`Sv` 之 JSDoc 與 README 已載固定 10 秒;無新需求不重提.
- 測試:`test/unit-client-construct.test.mjs`、`test/unit-client-token-timeout.test.mjs`(tokenTimeoutMs 之有效值與無效值)、`test/unit-server-verify-polling.test.mjs`(checkTimeoutMs 之有效值與無效值).

### R11 輪詢之身分驗證由使用端注入之鉤子負責,於任何副作用之前呼叫(2026-10-23 broadcast-run01;跨套件原則「框架不驗證 token,只呼叫使用方注入之函數」)

- 規則(伺服端 `opt.verifyPolling(input)`):
  1. 放行判準:回傳(或 resolve,thenable 以 Promise 吸收)**嚴格 `true`** 才放行;其他值(含 `1`、`'user-1'`、`{}`、`Object(true)`)、同步拋錯、reject、逾時(規則 8)一律拒絕.
  2. 拒絕處置:`pm.reject('[sys:polling] permission denied')`(固定訊息,不含原因)、**不建立任何狀態**(不寫佇列、不呼叫在線偵測、不取出已在線者之佇列、不刷新其在線資料)、發 error `{ msg: '[sys:polling] permission denied', err: <鉤子回傳值> }`;鉤子本身拋錯/reject 發 `{ msg: '[sys:polling] verifyPolling error', err: <所拋之值> }`(兩者回前端之訊息相同).
  3. 呼叫時點與快照:onExecute 內、**任何副作用之前**;全部副作用集中於 `poll()`,只在放行後呼叫(未注入者直接同步呼叫 `poll()`).已注入者先取一份 `inp = cloneDeep(input)`(保留循環參照),clientId 與 token 長度之檢查、記號之比對、交給鉤子者**皆為同一份,不再讀原輸入物件**(「檢查之值即使用之值」:同一事件物件上其他 execute 監聽共用同一 input、或其屬性為 getter 時,驗證與使用不致分歧);交出後本套件只用已取出之 clientId 與記號,故鉤子對它之改動不影響本套件.未注入者只讀 clientId、`__sysToken__` 與 `mark` 各一次,不複製.判斷順序(先到者先回):函數名 → 已停止 → clientId → token 長度 → 名額 → 記住 token → 讀取記號 → 驗證 → 已停止 → 驗證結果 → 是否已重新進入(規則 9)→ 名額 → 建立狀態並回覆.
  4. 交使用端之 data:**恆為 `{ clientId }`,不論是否注入鉤子**(2026-12-24;原為剝除 `__sysToken__` 後之輪詢輸入).clientEnter、clientLeave(含自然離線與停止補發)每次以新物件發出,在線偵測亦只收 `{ clientId }`(getClients);輸入之其他欄位(含 token 與記號)於該次輪詢結束後即不留存,需要者於鉤子內取得並自行保存.理由:①輸入由前端決定,在線期間留存之則大小無從限制(R17);②憑證不得進入事件資料與日誌,只交已檢查之 clientId 即無從帶出.不改動呼叫端之輸入.固定鍵 `__sysToken__` 仍以 `src/pollingTokenKey.mjs` 為單一定義.
  5. 停止:驗證在途時 clearBroadcast,各該輪詢立即以 `[sys:polling] stopped` 拒絕,不等鉤子(2026-12-24;原為不回應);鉤子其後之結果(true/false/拋錯皆然)捨棄,不建立狀態、不發任何事件(含 error)、不成為未處理之 rejection.停止後才到之輪詢不呼叫鉤子.
  6. 放行後之處理或回覆失敗(`poll()` 內拋錯、`pm.resolve` 拋錯):未停止者以 `failPoll` 發 `{ msg: '[sys:polling] error', err }` 並 `pm.reject('[sys:polling] error')`,使請求不懸置;`pm.reject` 亦拋錯者只再發一則 error,不成為未處理的 rejection(外審 sol#4 後補).
  7. 建構:以 `rd.strict` 讀取;給了非函數(undefined、null 除外;generator 函數〔`async function*` 與 `function*`〕與已撤銷之 Proxy 亦視為非函數)或讀取即拋錯者拋 `invalid opt.verifyPolling: must be a function`,opt 本身不是一般物件者拋 `invalid opt: must be a readable object`(同一讀取拋出,兩端同),先驗後配(R04).class 可通過建構,其呼叫結果不會是 `true`,故每次皆拒絕.
  8. 時限(2026-12-24):鉤子須於 `opt.checkTimeoutMs`(預設 10000ms,R05)內結算,逾時即依規則 2 拒絕,error 之 `msg` 為 `[sys:polling] verifyPolling (timeout) error`、`err` 為逾時錯誤;其後才得到之結果捨棄.作法:鉤子之結果先轉為不會 reject 之值,與停止用之 Promise 競速,外層以 wsemi `pmTimeout` 計時,故 `.catch` 只對應逾時——鉤子自己以任何值(含形似逾時或取消者)拒絕皆照規則 2 之 `verifyPolling error` 處理,不讀其屬性.停止用之 Promise 每次驗證各建一個,結算後自 `verifying` 移除.同步執行之鉤子無法中斷,時限對其無效(JSDoc 已載).
  9. 驗證期間離線並重新進入者拒絕(2026-12-24,L13 之根除):呼叫鉤子時在線之 clientId,於放行時若已是另一段在線期間(期間離線,而同一 clientId 又已重新進入),以規則 2 之固定訊息拒絕,發 `{ msg: '[sys:polling] permission denied', err: 'clientId re-entered during verification' }`;不取用其佇列、不刷新其在線期限.判斷以佇列物件之身分為準,不另增狀態:同一段在線期間沿用同一個物件(`poll` 以 `q.msgs.splice(0)` 就地取出,**不得換新物件**),離線時刪除、重新進入時新建.三種情形不拒絕:①呼叫鉤子時未在線(首次進入,含同一前端兩筆同時在途);②離線而無人重新進入(前端恢復連線之正常情形,**不得改為離線即拒**);③未離線而他筆輪詢先放行.同一前端自己重新進入後,其較早之在途輪詢亦被拒絕一次,下一輪照常.
  10. 使用端於鉤子內綁定 clientId 與身分者之契約(JSDoc、README 已載):歸屬之檢查與綁定須於鉤子最後一個 `await` 之後同步完成,隨即回傳 `true`;鉤子回 `true` 後仍可能因逾時、滿額、停止、規則 9 而不放行,此時沒有 `clientEnter` 與 `clientLeave`,綁定紀錄須自有清理;`clientLeave` 送達時該 clientId 可能已重新在線,解除前先以 `hasClient(clientId)` 為 `false` 確認(R18-8).
- 規則(前端 `opt.getToken`):每輪輪詢前同步呼叫(sync/async 皆可),回傳之值依 R19 轉為字串放於輪詢輸入 `__sysToken__`(不可用者取 `''`,使欄位不因傳輸時 undefined 而消失);拋錯、reject 或逾時 → 該輪**不發出輪詢**,經 `failPolling`(R06)通知並轉未連線,下一輪重新取得;取得期間停止 → 不發出輪詢(`cleared` 判斷,結果由停止判斷略過);execute 未回傳 Promise 者與未給 getToken 時同視為輪詢失敗(外層 Promise 會吸收非 Promise 之回傳值,故於 `pollOnce` 內明確檢查,外審 sol#5 後補);未給(undefined、null)→ 輸入恰為 `{ clientId, mark }` 且於計時器回呼內同步發出;非函數(判定同伺服端規則 7)或讀取即拋錯者拋 `invalid opt.getToken: must be a function`(R04);前端不限 token 長度(屬使用端自己之程式),JSDoc 載明伺服端之上限.
- 規則(前端取得 token 之時限,2026-12-25):每次呼叫須於 `opt.tokenTimeoutMs`(預設 10000ms,R05)內結算,逾時即該輪失敗(經 `failPolling`),`err` 為固定訊息 `getToken timeout` 之 `Error`,不含使用端之值;下一輪重新呼叫,不等前一次結束.其後才得到之 token 不送出,惟仍以 `remember` 記住(R14-3):使用端其後之錯誤可能含該字串;其後才 reject 者捨棄,不成為未處理之 rejection.作法同規則 8:結果先轉為不會 reject 之值,與停止用之 Promise 競速,外層以 `pmTimeout` 計時,故 `.catch` 只對應逾時.停止用之 Promise 每輪各建一個,**先建立才呼叫 `getToken`**(其內呼叫 `clearBroadcast` 者亦能結束等待);停止時隨即結束等待而清除時限計時器(R07).同步執行者無法中斷,時限對其無效(JSDoc、README 已載).
- 盤點:`grep -n "verifyPolling\|getToken\|tokenTimeoutMs\|pmTokenStop\|pollingTokenKey" src/*.mjs`
- 站點:伺服端——讀取與檢查 `Sv:145`(verifyPolling)、`:148`(checkTimeoutMs);訊息常數 `:217-225`;`verifying` `:228`;`verify` `:234-255`(鉤子唯一呼叫點 `:238`、時限 `:248`);`poll`(全部副作用)`:295-329`;`failPoll` `:332-335`;onExecute `:339-451`(取複本 `:361`、clientId `:364-369`、token 長度 `:372-376`、名額 `:379-382`、記住 token `:385`、讀取記號 `:389`、未注入之分流 `:392-395`、呼叫鉤子當下之佇列 `q0` `:399`、驗證鏈 `:400-444`〔停止 `:404`、拒絕 `:410-414`、重新進入之檢查 `:417-422`、名額 `:425-428`、放行 `:430`、放行後失敗之處置 `:433-444`〕);停止時結束在途驗證 `:499-501`;前端——檢查 `Cl:107`(getToken)、`:124`(tokenTimeoutMs);`fetchToken` `:235-249`(取得 token 之唯一呼叫點 `:238`、時限 `:245`);停止時結束等待 `:189-191`;`pollOnce` `:270-290`(停止判斷 `:276`、固定鍵 `:282`、非 Promise 檢查 `:285-287`);JSDoc:`Sv:60`、`:66-68`、`:72`(error 內容),`Cl:31`、`:38`(opt.getToken)、`:39`(opt.tokenTimeoutMs).全部已套.
- 刻意不套:①(已於 broadcast-run02 改為套用,見規則 4:未注入時亦剝除;相容影響只限含該鍵之輸入,而該鍵只有設了 `getToken` 的新版前端才會送出,自有套件庫內唯一使用端 w-serv-webdata 目前未送該鍵,使用端盤點見 broadcast-run01 報告).其後 data 改為恆 `{ clientId }`,見規則 4.②(已於 2026-12-24 改為套用,見規則 8;原為「鉤子逾時由使用端自理」).③拒絕限流——error 事件數量等於被拒輪詢數(審計 4.8「限流不在本輪」),JSDoc 載明.④鉤子回傳身分物件——需求為 boolean,身分紀錄由使用端自行處理.⑤clientId 歸屬檢查——由鉤子負責(JSDoc 載明,輸入已含 clientId).
- 測試:`test/unit-server-verify-polling.test.mjs`(53 案:放行 9、拒絕 9、呼叫時點與範圍 3、停止 7〔含多筆在途、一筆已結算而另一筆在途、鉤子內同步停止(其結果為 true 或永不結算)〕、在線期限〔假時鐘〕1、驗證期間離線並重新進入〔假時鐘〕5、時限〔假時鐘〕4、時限與鉤子結果之分辨 3、token 長度 3、建構與相容 9〔含 async generator、已撤銷之 Proxy、存取器拋錯、sync generator、class〕)、`test/unit-client-get-token.test.mjs`(12 案)、`test/unit-client-token-timeout.test.mjs`(9 案:逾時與恢復、連線後逾時、預設值與無效值、逾時後之 token 與 reject、遮罩、固定訊息、計時器於完成與停止時清除、於 getToken 內停止)、`test/api-broadcast-verify-polling.test.mjs`(4 案,真 w-conver-hapi,埠 8098;含「伺服端未提供鉤子而前端有 getToken」).以下為歷次驗證之紀錄(當時之契約,2026-12-24 之結果見該次報告):變異驗證 22 點(21 點為真變異、全部被抓到,含「拿掉鉤子呼叫」S-M1、「鉤子移到副作用之後」S-M2;1 點為等價變異對照,存活如預期;於 41 條時跑,其後僅增 L12 釘選 1 條);修前(HEAD 之 src)跑同一批 41 條測試 35 條紅、6 條相容/設計釘選綠;腳本與結果見 broadcast-run01 報告之證據夾.broadcast-run02(未提供鉤子時一律剝除):對 run01 定稿之 src 跑 run02 之測試檔(35 條)3 條紅(未提供+含鍵、未提供+含鍵+循環參照、API 版本錯置)、32 條綠(含「不含鍵者原物件交付、同步回應」釘選);伺服端變異 15 點——新增 N-M1(未提供時不剝除)、N-M2(就地改動原物件)、N-M3(不含鍵亦取副本)、N-M4(以值之真偽判斷)、N-M5(淺拷貝)、N-M6(含鍵仍交原物件),及沿用 S-M1/2/3/4/5/8/11/13,14 點真變異全被抓到,S-M12 等價變異存活如預期;證據見 broadcast-run02 報告之證據夾.

### R19 前端送出之 token 與等候(2026-12-30)

- 規則:
  - ①`getToken` 所得之值(Promise 者為其結果)只由 `cvToken` 轉為送出之 token:字串原樣,有限數字為其文字,其餘為空字串;固定鍵恆存在.
  - ②是否等候以 wsemi `isThenable` 判定,同語言之 `await`:Promise 與其他具 `then` 函數之物件皆等候;讀取 `then` 即拋錯者(含已撤銷之 Proxy)不等候,視為沒有 token.
  - ③每輪回傳**同一個尚未完成之 Promise** 者,只於其上等候一次(`genPollToken`),其後各輪接手其結果;換成另一個 Promise,或該 Promise 已完成者,照常等候.前提:輪詢不重疊(R06 之 `execIng`),被接手之輪必已逾時.
  - ④給了而不可送出之值於 `opt.debug: true` 時提示一次(`rd.warn`,不含值);`undefined`、`null` 為沒有 token 之正常表示,不提示.
  - ⑤遮罩清單記送出之文字(`remember`),逾時後才得到者亦然(R14-3).
- 理由:等候登入之前端每輪(預設 2 秒)於同一個 Promise 上加掛處理者,隨等候時間無限增加;數字之 token 靜默送空字串,使用端無從得知.
- 單一擁有者:`src/cvToken.mjs`、`src/genPollToken.mjs`(w-serv-webdata 之其他請求引用同一份,使輪詢與其他請求送出者相同;改其行為前先查該套件);提示與遮罩之接線在 `Cl:111-121`(`pollToken`).
- 盤點:`git grep -n -e "getToken()" -e "pollToken()" -e "cvToken(" -- src`(可執行者:`genPollToken` 內 1 處呼叫 `getToken()`,`fetchToken` 1 處呼叫 `pollToken()`).
- 測試:`test/unit-client-poll-token.test.mjs`(14 案;修前版紅 5 案).

### R17 遠端能使之增加之狀態皆有上限(2026-12-24,排程第 1499 項)

- 規則:伺服端因輪詢而留存或佔用者,每一種皆須有上限或時限(在線者與其佇列有上限,等待驗證者只有時限,B9);達上限即以固定訊息拒絕、不建立任何狀態,已在線者不受影響.新增任何隨輪詢增加之狀態時,須先於下表補一列.
- 站點全集(盤點:`grep -n "new Map(\|new Set(\|new WeakMap(\|alive(\|pmTimeout(\|remember(" src/*.mjs`,命中 15 處:`genEeEmit.mjs` 2〔`Ge:9`、`:207`,B10〕、伺服端程式碼 8〔`Sv:155`、`:168`、`:196`、`:228`、`:248`、`:385`、`:504`、`:539`;`:539` 之 Set 為修剪時之暫存、不留存〕與 JSDoc 1、`genDiag.mjs` 2〔`book` 即遮罩清單,另 1 為註解〕、前端 2〔自己所得之 token 與其時限,非遠端〕;逐一對應下表):

| # | 狀態 | 上限 | 站點 | 判準 |
|---|---|---|---|---|
| B1 | 在線身分(`ea`、`delivered`) | `opt.maxClients`,預設 10000;每項只含 clientId | `Sv:151`、`:264-266`、`:379`、`:425` | 已套;與佇列同時建立、同時移除,故以佇列數判斷 |
| B2 | 佇列數(`broadcastMessages`) | 同 B1;每個佇列除訊息外只有固定大小之隨機識別與批數 | 同 B1、`Sv:34-36` | 已套;前端所給之記號只作比較、不留存(R18-5) |
| B3 | clientId 長度 | 128 碼元(固定) | `src/checkClientId.mjs`、`Sv:366` | 已套(R02) |
| B4 | token 長度 | 16384 碼元(固定) | `Sv:27`、`:373` | 已套(R02);依據:Node 之請求標頭總量預設上限為 16 KB,同一 token 若亦放在標頭,超過者本來就送不出去 |
| B5 | 遮罩清單 | 64 個 token,各受 B4 限制 | `src/genDiag.mjs` 之 `TOKEN_MAX` | 已套(R14-3) |
| B6 | 在途之驗證 | 每筆至多 `opt.checkTimeoutMs`,預設 10000ms | `Sv:148`、`:228`、`:248-254` | 已套(R11-8) |
| B7 | error 事件(滿額而被拒者) | 彙總,兩則至少相隔 60 次修剪(每次 1 秒) | `Sv:268-287`、`:552` | 已套(見下) |
| B8 | 佇列則數 | 不設 | `Sv:455-471` | 刻意不套:訊息本體各佇列共用同一份(輪詢取走時才複製而交出,R18-11,故留存量不隨在線數增加),佇列只含在線期限內尚未取走之廣播,其則數由部署方呼叫 `broadcast` 之次數決定,遠端無從增加 |
| B9 | 在途驗證之筆數 | 不設 | `Sv:228` | 刻意不套:在途驗證由時限結束(B6),其筆數不受連線數限制,由部署方以通訊層之限流與訊息大小上限控制;`checkTimeoutMs` 越大,同時留存者越多(JSDoc、README〈Limits〉已載) |
| B10 | 停止時尚未送達之補發(`finals`,R08) | 每個在線者兩則,在線者受 B1 限制 | `Ge:9`、`:204-215` | 已套:只於停止時產生,約 1 ms 內送達即移出;輪詢不會使之增加 |

- 名額:新 clientId 而佇列數已達上限者回 `[sys:polling] too many clients`;查兩次——呼叫鉤子之前(滿額時不必呼叫)與放行之後、建立狀態之前(驗證期間可能已滿).以驗證放行者計,在途之驗證不占名額;離線後名額即釋出.
- 預設 10000 之依據(2026-12-24 改為實測;原為推論):在線數達上限時之成本,取決於在線偵測於每次進出如何取得在線數——以計數器維護者,全部進入之合計在 1 秒以內,預設值可用;逐次重數者之成本隨在線數之平方增加,不可用於此上限.故本套件之 wsemi 下限須為以計數器維護在線數之版本,此為發布之前置條件(見 `sgud/state/state.md`).
- 滿額之通知不逐次發出:`nRejected` 計次,由既有之 1 秒修剪計時器於 `trace('prune')` 之後彙總為 `{ msg: '[sys:polling] too many clients', err: { maxClients, rejected } }`(`rejected` 為上次通知後被拒之輪詢次數).首次於下一次修剪,其後至少隔 60 次;無被拒者不發;以修剪次數計,不讀時鐘.停止後由 `eeEmit` 之閘門略過(R16-S3).
- 測試:`test/unit-server-max-clients.test.mjs`(名額、釋出、鉤子前後各查一次、驗證結果先於第二次之名額、跨離線後以當下是否在線為準、同一新前端兩筆在途、判斷順序、預設值之邊界、大於預設之值、彙總之首次與間隔、停止、無 error 監聽者)、`test/unit-server-verify-polling.test.mjs`(時限、token 長度)、`test/unit-server-polling-input.test.mjs`(clientId 長度、data 只含 clientId)、`test/unit-diag-output.test.mjs`(被拒之 token 不進遮罩清單、清單至多 64 個).

### 跨套件規格〈服務端之檢測原則〉D1–D6 對照(2026-12-24)

| 條 | 內容 | 結果 | 依據 |
|---|---|---|---|
| D1 | 檢查函數之結果恰為 `true` 才放行;非同步者須有時限;文件寫明時限對同步函數無效 | 符合 | R11-1、R11-8;JSDoc `Sv:66`、README〈Identity verification〉 |
| D2 | 每條自訂路由須宣告誰能使用 | 不適用 | 本套件不收自訂路由,只處理單一函數名 `[sys:polling]`(R09),其能否使用由 `verifyPolling` 決定 |
| D3 | 驗證之前不讀取、不解壓、不解析本體 | 不適用於本層 | 本體由通訊物件讀取,本套件收到者已為解析後之輸入;本層所及者為驗證前不建立任何狀態(R11-3) |
| D4 | 未給驗證函數時沿用放行並於啟動時明顯提示;給錯者拒絕啟動 | 符合 | R14-S11、R11-7 |
| D5 | 單一錯誤出口,對外只回固定訊息;皆須有回覆 | 符合 | 回前端者只有 `Sv:217-221` 與 `:334` 之固定訊息;細節只經 error 事件或診斷輸出;處理失敗、逾時、停止當下已收到者皆有回覆(R07、R11-6).停止後才到者由通訊服務回應(L8) |
| D6 | 測試以實際路由對照權限表 | 不適用(無路由表);同旨之測試已有 | `unit-server-polling-input`(只回應 `[sys:polling]`)、`unit-server-verify-polling`(未授權者一律被拒) |
