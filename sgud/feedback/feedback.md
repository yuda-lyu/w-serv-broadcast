# 回饋(feedback)

本檔記任務中發現之自有套件、全域技能、全域設定之調整與抽提提案,只增不改;處置結果另記一列,供主控核實、盤點與整合.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-20 | 自有套件 | w-conver-hapi | `WConverhpServer` 之 `opt.port` 不收 0、亦不回報實際監聽埠,使用端之夾具須先另行取號再交給伺服器,取號與綁定之間有被搶走之空窗.建議支援 `port: 0` 並回報實際埠(本套件以 `test/tools/helpers.mjs` 之 `getFreePort` 繞行,非必做). | `node_modules/w-conver-hapi/src/WConverhpServer.mjs` 之 port 檢核(無效值取預設 8080);經驗 E35. |
| 2026-12-20 | 自有套件 | w-serv-webdata | 本套件改為建構後立即輪詢(R15)後,①其 `test/api-servdata.test.mjs` 倚賴首輪晚於伺服端 2000ms 之定時資料更新,預期轉紅,須改事件同步;②`genPollingGate` 以首次放行綁定 clientId 與身分,首輪時 token 尚未可取得且伺服端允許匿名輪詢者會綁成匿名身分,建議於 JSDoc 要求建構前端時 token 已可取得,或另行處理匿名綁定. | 靜態讀碼,未實跑該套件測試:`test/api-servdata.test.mjs`、`src/genPollingGate.mjs:83-90`;經驗 E36. |
| 2026-12-21 | 自有套件 | w-serv-webdata | 承接 2026-12-20 同對象第二列②之修正:本套件 `opt.getToken` 之首輪行為為「同步回傳字串者即帶該 token;回傳 Promise(如 async 函數)者首輪等其 resolve 後才發出;只有同步回傳非字串者首輪帶空字串」,原敘述「token 須於建構時即可取得」過嚴且不確.該套件若以 async 函數提供 `getToken`,不受匿名綁定風險影響;僅同步回傳且可能為 undefined 者須注意(本套件 JSDoc 與 README 已更正,行為未變). | 本套件 `src/WServBroadcastClient.mjs` 之 pollOnce(getToken 同步呼叫並以 Promise 包裹其回傳值);測試 `test/unit-client-get-token.test.mjs`(既有)、`test/unit-client-stop-in-trace.test.mjs`(async getToken 之案);經驗 E38. |
| 2026-12-21 | 全域技能 | role-coder-for-test(references/mutation.md 第 27 點) | 機械變異工具之預設運算子只變異條件、回傳值、引數,不變異賦值敘述與獨立 `return`;「早退時重置狀態旗標」「早退之 return」類改動須以手寫(`--custom`)成對變異(移除、反向)補,存活者以成對存活加讀取者推演證等價.建議於第 27 點補一句此兩類盲點.另 `cond-neg` 使整個非同步套件懸置而逾時者,以 `--rerun … --test-files <相關檔> --test-timeout <毫秒> --bail` 縮範圍重跑即可轉被殺. | 本輪 mutcheck 首輪 4 項(2 項逾時、1 項存活),`--custom` 補 6 項(C001、C002 存活為等價);經驗 E39. |
| 2026-12-24 | 全域技能 | role-coder-for-test(references/mutation.md) | #5 更正 2026-12-21 末列所引之條號:該列所稱「第 27 點」現為第 15 點(現檔只到第 17 點).該點已載明機械變異只對留存之行取點、全殺後須另手寫「刪去之行、對調順序」等變異,故該列建議補述之盲點已涵蓋其一部分;「賦值敘述與獨立之 `return` 不變異」仍未明寫. | 該技能現行之 `references/mutation.md` 第 15 點;承接 2026-12-21 同對象之列. |
| 2026-12-24 | 全域技能 | role-coder-for-test(references/timer-tests.md、references/mutation.md) | #6 建議補兩點:①找「固定等待後即作肯定斷言」之案,可用預載檔包住 `setTimeout`,於 `process.nextTick` 忙等至該計時器到期之後(注入事件迴圈停頓),一次跑完全部 unit 檔即列出;停頓點放 `setImmediate` 則太晚而全綠,須先以已知之案驗過.②偶發案會使變異誤記為「被殺」:判殺之案須載入被變異之檔,可由 `result.json` 之 `killedBy` 與各測試檔之 import 機械核對. | `sgud/exp/experience.md` E46;該技能 `timer-tests.md` 第 57 行只載於接縫注入延遲,`mutation.md` 第 9 點只載看案名. |
| 2026-12-25 | 全域技能 | role-coder-for-test(references/mutation.md) | 建議於「各變異置於獨立目錄載入」處補一句:以載入掛鉤代入變異檔者,掛鉤須記下實際代入之檔名,執行器於每項跑完後核對被改之檔皆已載入,不在者不採計.掛鉤之路徑樣式寫錯時沒有任何錯誤,各項皆呈「存活」. | `sgud/exp/experience.md` E50;該檔第 16 行只載獨立目錄,第 9 點只載看失敗原因與案名(存活者無從適用). |
