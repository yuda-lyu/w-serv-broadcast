//pollingTokenKey, 輪詢之輸入中放置使用端token之固定鍵(內部使用, 前後端共用)
//  前端opt.getToken之回傳值放於此鍵; 伺服端只用於長度檢查、交給opt.verifyPolling與診斷輸出之遮罩清單, 不交給使用端監聽(clientEnter、clientLeave與getClients之data恆為{ clientId })
//  鍵名與w-serv-webdata系統函數之token鍵一致(__sysToken__)
let pollingTokenKey = '__sysToken__'


export default pollingTokenKey
