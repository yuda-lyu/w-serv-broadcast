# 現況(state)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程見 `sgud/exp/experience.md`);藍圖見 `sgud/rule/rulebook.md`.

- 套件版本:`package.json` 為 1.1.96.晚於 1.1.96 之改動為下列〈本輪〉一批(可見行為改變,清單見 README〈Breaking changes〉與規則帳本第 4 節).
- 依賴:wsemi `^1.9.135`(其 `alive` 自 1.9.127 起以計數器維護在線數,依據見規則帳本 R17);測試用 w-conver-hapi `^2.1.92`.

## 本輪(so2061,2027-01-01,晚於 1.1.96,外審發現之修正)

- 改程式:複製或讀取輪詢輸入期間伺服端被停止者(只及於同一行程內直接給 `execute` 事件帶 getter 之物件者),該次輪詢以 `[sys:polling] stopped` 拒絕,不論其後正常返回、得無效值或拋錯,且不呼叫鉤子、不建立狀態(R07).
- 只改文件:README `onTrace` 一節寫明只供觀察,不要於其中建構或停止.
- 驗證(2027-01-02,Windows、Node 26、wsemi 1.9.137):全套 424 passing／0 failing(單次).`src/` 只改 JSDoc(generator 函數不論 async 與 sync 皆非有效之鉤子,依 wsemi `isCallbackFun` 1.9.136 起之判定);替換時鐘之測試改使 `performance.now` 隨 `Date` 而行.
- 驗證(2027-01-01,Windows、Node 26、wsemi 1.9.134):全套 424 passing／0 failing(單次;依賴升為 wsemi 1.9.135 後主控另跑一次相同;未做連跑 5 次與另一工作目錄).定稿之測試對改前 `src/` 16 紅,其餘為對照.機械變異 13 項殺 12、等價 1,逾時 0;單點改回 5 項皆轉紅.eslint 0;`readme-lint`、`eol-check`、`private-guard` 通過.

## 前一輪(2026-12-30,1.1.96,前端送出之 token 與等候,R19)

- 改程式:前端 `getToken` 之值轉為字串送出(有限數字為其文字);每輪回傳同一個尚未完成之 Promise 者只等候一次;`opt.debug` 時提示不可送出之值.兩支函數(`src/cvToken.mjs`、`src/genPollToken.mjs`)移自 w-serv-webdata,該套件改為引用本套件者.
- 驗證(2026-12-30,Windows、Node 26、wsemi 1.9.132):全套 407 passing、0 failing(新增 14 案,修前版紅 5 案).

## 更前一輪(bc1871,2026-12-30,1.1.95,外審發現之修正)

- 改程式:停止後於同一事件物件立即重建者,前一實體尚未送達之補發於掛載之前先送出(R08);`broadcast`、`getMessages` 複製失敗者拋固定訊息之錯誤,原因在 `cause`(R18-12).
- 只改文件:長度單位寫明為 UTF-16 碼元(R02);`opt.debug` 之提示每行程至多 256 種(R14-S12);資料須能以 JSON 表示(L15);執行環境最低版本更正為 Node.js 24、Chrome 71、Edge 79、Firefox 78、Safari 與 iOS 16.4(R04).
- 驗證(2026-12-30,Windows、Node 26、wsemi 1.9.130、w-conver-hapi 2.1.92):全套 393 passing、0 failing(新增 14 案);改動行機械變異 43 項殺 39 項,存活 4 項等價;逐項改回 15 項皆有測試轉紅;有效輸入之新舊對拍 43 組無差異.未驗:瀏覽器內之執行,以及最低版本之實跑(依語法與內建物件推得).

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試 |
|---|---|---|---|
| 伺服端廣播、佇列、在線偵測(clientEnter/clientLeave/clientChange;data 恆為 `{ clientId }`) | 完成 | R01、R03、R07、R11-4 | `unit-server-*`、`api-broadcast-polling`、`broadcast` |
| 離線時先清該 clientId 之佇列,才通知 `opt.onTrace` 與發 clientLeave/clientChange(其後同 clientId 輪詢得新空佇列) | 完成 | R12、R07 | `unit-server-leave-queue`(18,假時鐘) |
| 輪詢交出之訊息為副本(收到者改動不及其他 clientId 之佇列與 `getMessages()`) | 完成 | R18-11、R17-B8 | `unit-server-polling-input`(12)、`unit-server-mark`(14) |
| 前端輪詢、openOnce/open/broadcast/error | 完成 | R01、R02、R05、R06 | `unit-client-*`、`api-broadcast-polling` |
| 廣播可能遺失之告知:前端 `missed` 事件(記號 `mark` 隨輪詢往返;新舊版混用者照常收廣播而無此事件) | 完成 | R18、L3 | `unit-server-mark`(14)、`unit-client-missed`(10)、`unit-missed-link`(10)、`api-broadcast-missed`(3) |
| 伺服端查詢是否在線 `hasClient(clientId)`(布林) | 完成 | R18-8、R17 | `unit-server-has-client`(4) |
| 前端建構後立即輪詢一次(其後照 `timePolling` 週期;首輪前停止則不發出) | 完成 | R15、R07 | `unit-client-first-poll`(6) |
| 停止為終態且冪等;停止後不派發;停止當下已收到之輪詢皆有回覆(`[sys:polling] stopped`),含複製與讀取其輸入期間停止者 | 完成 | R01、R07 | `unit-server-clear`、`unit-client-clear`、`unit-server-verify-polling` |
| 停止後可於同一事件物件立即重建(前一實體尚未送達之補發於掛載之前先送出) | 完成 | R08、R17-B10 | `unit-server-rebuild`(8)、`unit-server-construct`(19) |
| 廣播之資料無法複製者,`broadcast` 與 `getMessages` 拋固定訊息之錯誤(原因在 `cause`),佇列不變;`undefined` 送達為 `null` | 完成 | R18-12、L15 | `unit-server-data`(6) |
| 協定邊界雙向驗證(回應形狀,含空洞之陣列不合;clientId 1 至 128、token 至多 16384,以 UTF-16 碼元計) | 完成 | R02 | `unit-client-response`(8)、`unit-server-polling-input`(12)、`unit-server-verify-polling`(53) |
| 建構先驗後配(通訊物件以其方法判定、含繼承而來者;`opt` 本身、給錯即拋之選項;`opt.debug` 提示;改用事件物件之提示於選項檢測全部通過後才輸出) | 完成 | R04、R14-S6 | `unit-client-construct`(24)、`unit-server-construct`(19) |
| 停止時中止在途之輪詢請求(opt.signal) | 完成 | R10 | `unit-client-abort*`、`api-broadcast-polling`(api client stop) |
| error 事件 `{ msg, err }` 與監聽器拋錯隔離 | 完成 | R01 | `unit-listener-error` |
| 輪詢之身分驗證鉤子:伺服端 `opt.verifyPolling`(時限 `opt.checkTimeoutMs`;驗證期間已重新進入者拒絕)、前端 `opt.getToken`(時限 `opt.tokenTimeoutMs`)、固定鍵 `__sysToken__` | 完成 | R11、R04、R05 | `unit-server-verify-polling`(53)、`unit-client-get-token`(12)、`unit-client-token-timeout`(9)、`api-broadcast-verify-polling`(4) |
| 前端送出之 token 恆為字串;同一個尚未完成之 Promise 只等候一次 | 完成 | R19 | `unit-client-poll-token`(14) |
| 遠端能使之增加之狀態皆有上限(`opt.maxClients`、clientId 與 token 長度、遮罩清單、驗證時限;滿額之彙總通知) | 完成 | R17、R02 | `unit-server-max-clients`(18) |
| 觀察回調 `opt.onTrace`(前端:start/tick/request/result/stop;伺服端:alive 轉交/prune/stop;兩端共用:emit/deliver/report) | 完成 | R13 | `unit-trace-client`(12)、`unit-trace-server`(9) |
| 觀察回調內與通訊物件之 `execute` 內停止(`tick`/`request` 回調內停止者該輪不發出;停止後 `stop` 為最後一個通知;其餘由派發閘門涵蓋) | 完成 | R16、R13、R07 | `unit-client-stop-in-trace`(31)、`unit-server-stop-in-trace`(3) |
| 診斷輸出經 wsemi `getDiag`(預設只輸出標籤與安全摘要、不含錯誤值;token 遮罩;`logDetail`/`funLog` 給錯取預設;未給 `verifyPolling` 之啟動提示) | 完成 | R14 | `unit-diag-output`(40)、`unit-listener-error` |

## 已知缺口(皆為刻意不修或範圍外,詳見規則帳本第 2 節)

- L1 通訊物件不支援 opt.signal 時,停止後其請求照常完成或重試.
- L3 傳遞為至多一次,遺失者不補送;前端由 `missed` 事件得知可能遺失(R18).
- L9 `verifyPolling` 之時限對同步執行之鉤子無效(前端 `getToken` 之時限亦同);L10 拒絕不限流;L11 未注入 `verifyPolling` 時預設放行(啟動時提示).
- 等待 `verifyPolling` 之輪詢筆數不設上限,每筆至多保留 `checkTimeoutMs`(R17-B9;由部署方於通訊層限制).

## 待辦與下游

- T1 前端「連線→未連線」反向事件(日後另案).T2 既有測試檔內重複之 delay/poll 可收斂.T4 各檔輪詢上限型 `waitFor` 逐步改等 `onTrace` 事件.
- R13 之 12 項手寫變異只執行過 1 項(2026-10-29);其後該區之改動行另以機械變異驗過(E39、sb1499),原 12 項未補跑.
- 待裁示(R14):①`error` **事件**之 `err`(使用端監聽者取得者)是否經 `diag.err` 遮罩——現為原值(JSDoc、README 已載使用端自行輸出須自行處理);②wsemi `evEmit` 提供診斷輸出之注入點後,本套件 `genEeEmit.mjs` 之 funEmit 攔截可移除.
- 對使用端之契約(升級時逐條核對;自有套件庫內之使用端為 w-serv-webdata,本輪未改該套件,未跑其測試):
  - 於鉤子內綁定 clientId 與身分者:檢查與綁定須於鉤子最後一個 `await` 之後同步完成;鉤子回 `true` 後仍可能不放行而沒有 `clientEnter` 與 `clientLeave`,綁定紀錄須自有上限與清理;`clientLeave` 時先以 `hasClient(clientId)` 為 `false` 確認該 clientId 未重新在線才解除(R11-10).
  - 輪詢輸入為 `{ clientId, mark }`(有 `getToken` 者另帶 `__sysToken__`):鉤子、包裝 `execute` 者與測試逐一核對整個輸入,或只收已知鍵者,須容許 `mark`(R18).
  - 以廣播維持狀態者於 `openOnce` 與每次 `missed` 取得完整狀態,不必另於 `open` 補取(R18-7);包裝本套件者若另建事件物件,須自行轉發 `missed`.
  - 包裝本套件者自行決定是否轉交 `checkTimeoutMs`、`maxClients`、`tokenTimeoutMs`、`logDetail`、`funLog`、`debug`,未轉交者用本套件之預設(診斷輸出為安全摘要).
  - `clientEnter`、`clientLeave` 之 data 只有 `clientId`,文件或程式倚賴其他輸入欄位者須同改.
  - 同一事件物件上對所有函數名同步回應之監聽須略過 `[sys:polling]`(L12):提供鉤子後本套件之回覆為非同步,該監聽會先結算.
  - 首輪立即輪詢(R15):倚賴首輪晚於某事者須改為事件同步;`getToken` 同步回傳不可用之值(如 `undefined`)且伺服端允許匿名輪詢者,首輪以匿名身分進入.
- 下游之測試可改引用兩端 `opt.onTrace` 為同步點(R13);`prune.removed` 為保底路徑之計數,正常恆為 0.
