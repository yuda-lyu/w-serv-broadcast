# 回饋(feedback)

本檔記任務中發現之自有套件、全域技能、全域設定之調整與抽提提案,只增不改;處置結果另記一列,供主控核實、盤點與整合.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-12-20 | 自有套件 | w-conver-hapi | `WConverhpServer` 之 `opt.port` 不收 0、亦不回報實際監聽埠,使用端之夾具須先另行取號再交給伺服器,取號與綁定之間有被搶走之空窗.建議支援 `port: 0` 並回報實際埠(本套件以 `test/tools/helpers.mjs` 之 `getFreePort` 繞行,非必做). | `node_modules/w-conver-hapi/src/WConverhpServer.mjs` 之 port 檢核(無效值取預設 8080);經驗 E35. |
| 2026-12-20 | 自有套件 | w-serv-webdata | 本套件改為建構後立即輪詢(R15)後,①其 `test/api-servdata.test.mjs` 倚賴首輪晚於伺服端 2000ms 之定時資料更新,預期轉紅,須改事件同步;②`genPollingGate` 以首次放行綁定 clientId 與身分,首輪時 token 尚未可取得且伺服端允許匿名輪詢者會綁成匿名身分,建議於 JSDoc 要求建構前端時 token 已可取得,或另行處理匿名綁定. | 靜態讀碼,未實跑該套件測試:`test/api-servdata.test.mjs`、`src/genPollingGate.mjs:83-90`;經驗 E36. |
