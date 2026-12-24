# 現況(state)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程見 `sgud/exp/experience.md`);藍圖見 `sgud/rule/rulebook.md`.

- 套件版本:`package.json` 為 1.1.89.晚於 1.1.89 之改動為下列 sb1499 一批(破壞性,清單見 README〈Breaking changes〉與規則帳本第 4 節),版號由主控決定.
- 依賴下限:wsemi `^1.9.126`(其 `alive` 以計數器維護在線數,依據見規則帳本 R17).

## 本輪(sb1499,2026-12-24,排程第 1499 項)

- 內容:兩端建構子之入口檢測改嚴(`opt` 本身、`verifyPolling`、`getToken`、通訊物件之方法);`logDetail`、`funLog` 給錯改取預設,`opt.debug` 時提示;伺服端新增 `checkTimeoutMs`、`maxClients`,clientId 與 token 限長,交使用端之 data 恆為 `{ clientId }`;停止當下之輪詢皆有回覆;未給 `verifyPolling` 時啟動提示;驗證期間 clientId 已離線並重新進入者拒絕(R11-9);驗證不放行時再記一次 token 使其遮罩;`onTrace` 與通訊物件之 `clientId` 給錯時 `opt.debug` 提示;選項讀取改為業務鍵在前.
- 驗證(2026-12-24,Windows、Node 26、wsemi 1.9.125、w-conver-hapi 2.1.86):第一輪全套 277 passing、0 failing(平行、串行、另一目錄之複本各跑過),改動行機械變異 241 項,補案後剩 4 項存活,皆等價.第二輪補 25 案;手寫變異 35 項殺 34 項,存活 1 項等價.審查後 token 改隨事件帶出而不再記一次,補 1 案(共 303 案);eslint 0;全套於發布前以 wsemi 1.9.126、w-conver-hapi 2.1.87 執行.

## 功能現況

| 功能 | 狀態 | 規則帳本 | 測試 |
|---|---|---|---|
| 伺服端廣播、佇列、在線偵測(clientEnter/clientLeave/clientChange;data 恆為 `{ clientId }`) | 完成 | R01、R03、R07、R11-4 | `unit-server-*`、`api-broadcast-polling`、`broadcast` |
| 離線時先清該 clientId 之佇列,才發 clientLeave/clientChange(其後同 clientId 輪詢得新空佇列) | 完成 | R12、R07 | `unit-server-leave-queue`(15,假時鐘) |
| 前端輪詢、openOnce/open/broadcast/error | 完成 | R01、R02、R05、R06 | `unit-client-*`、`api-broadcast-polling` |
| 前端建構後立即輪詢一次(其後照 `timePolling` 週期;首輪前停止則不發出) | 完成 | R15、R07 | `unit-client-first-poll`(6) |
| 停止為終態且冪等;停止後不派發;停止當下已收到之輪詢皆有回覆(`[sys:polling] stopped`) | 完成 | R01、R07 | `unit-server-clear`、`unit-client-clear`、`unit-server-verify-polling` |
| 協定邊界雙向驗證(回應形狀;clientId 1 至 128 字;token 至多 16384 字) | 完成 | R02 | `unit-client-response`、`unit-server-polling-input`、`unit-server-verify-polling` |
| 建構先驗後配(通訊物件之方法、`opt` 本身、給錯即拋之選項;`opt.debug` 提示) | 完成 | R04 | `unit-*-construct` |
| 停止時中止在途之輪詢請求(opt.signal) | 完成 | R10 | `unit-client-abort*`、`api-broadcast-polling`(api client stop) |
| error 事件 `{ msg, err }` 與監聽器拋錯隔離 | 完成 | R01 | `unit-listener-error` |
| 輪詢之身分驗證鉤子:伺服端 `opt.verifyPolling`(時限 `opt.checkTimeoutMs`;驗證期間已重新進入者拒絕)、前端 `opt.getToken`、固定鍵 `__sysToken__` | 完成 | R11、R04 | `unit-server-verify-polling`(53)、`unit-client-get-token`(12)、`api-broadcast-verify-polling`(4) |
| 遠端能使之增加之狀態皆有上限(`opt.maxClients`、clientId 與 token 長度、遮罩清單、驗證時限;滿額之彙總通知) | 完成 | R17、R02 | `unit-server-max-clients`(18) |
| 觀察回調 `opt.onTrace`(前端:start/tick/request/result/stop;伺服端:alive 轉交/prune/stop;兩端共用:emit/deliver/report) | 完成 | R13 | `unit-trace-client`(12)、`unit-trace-server`(9) |
| 觀察回調內停止(`tick`/`request` 回調內停止者該輪不發出;其餘由派發閘門涵蓋) | 完成 | R16、R13、R07 | `unit-client-stop-in-trace`(18)、`unit-server-stop-in-trace`(3) |
| 診斷輸出經 wsemi `getDiag`(預設只輸出標籤與安全摘要、不含錯誤值;token 遮罩;`logDetail`/`funLog` 給錯取預設;未給 `verifyPolling` 之啟動提示) | 完成 | R14 | `unit-diag-output`(39)、`unit-listener-error` |

## 已知缺口(皆為刻意不修或範圍外,詳見規則帳本第 2 節)

- L1 通訊物件不支援 opt.signal 時,停止後其請求照常完成或重試.
- L3 傳遞為至多一次.
- L9 `verifyPolling` 之時限對同步執行之鉤子無效;L10 拒絕不限流;L11 未注入 `verifyPolling` 時預設放行(啟動時提示).
- L14 前端 `getToken` 永不結算時,該前端其後不再輪詢且無通知(既有行為;時限須由 `getToken` 自理,JSDoc 與 README 已載;程式改動另案).
- 等待 `verifyPolling` 之輪詢筆數不設上限,每筆至多保留 `checkTimeoutMs`(R17-B9;由部署方於通訊層限制).

## 待辦與下游

- T1 前端「連線→未連線」反向事件(日後另案).T2 既有測試檔內重複之 delay/poll 可收斂.T4 各檔輪詢上限型 `waitFor` 逐步改等 `onTrace` 事件.
- R13 之 12 項手寫變異只執行過 1 項(2026-10-29);其後該區之改動行另以機械變異驗過(E39、sb1499),原 12 項未補跑.
- 待裁示(R14):①`error` **事件**之 `err`(使用端監聽者取得者)是否經 `diag.err` 遮罩——現為原值(JSDoc、README 已載使用端自行輸出須自行處理);②wsemi `evEmit` 提供診斷輸出之注入點後,本套件 `genEeEmit.mjs` 之 funEmit 攔截可移除.
- 對使用端之契約(升級時逐條核對;自有套件庫內之使用端為 w-serv-webdata,本輪未改該套件,未跑其測試):
  - 於鉤子內綁定 clientId 與身分者:檢查與綁定須於鉤子最後一個 `await` 之後同步完成;鉤子回 `true` 後仍可能不放行而沒有 `clientEnter` 與 `clientLeave`,綁定紀錄須自有上限與清理;`clientLeave` 時先以 `getClients()` 確認該 clientId 未重新在線才解除(R11-10).
  - 包裝本套件者自行決定是否轉交 `checkTimeoutMs`、`maxClients`、`logDetail`、`funLog`、`debug`,未轉交者用本套件之預設(診斷輸出為安全摘要).
  - `clientEnter`、`clientLeave` 之 data 只有 `clientId`,文件或程式倚賴其他輸入欄位者須同改.
  - 同一事件物件上對所有函數名同步回應之監聽須略過 `[sys:polling]`(L12):提供鉤子後本套件之回覆為非同步,該監聽會先結算.
  - 首輪立即輪詢(R15):倚賴首輪晚於某事者須改為事件同步;`getToken` 同步回傳非字串且伺服端允許匿名輪詢者,首輪以匿名身分進入.
- 下游之測試可改引用兩端 `opt.onTrace` 為同步點(R13);`prune.removed` 為保底路徑之計數,正常恆為 0.
