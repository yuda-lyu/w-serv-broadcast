//本檔為測試共用之輔助函式, 不含測試案例(檔名不帶.test., 不被mocha之test/*.test.mjs抓取)


//waitServerReady, 待真WConverhpServer(已加上本套件伺服端者)可服務: 等其ready(啟動成功為true, 失敗為false, 不reject)
//why: 啟動後固定等待於高負載下可能不足; 啟動失敗(例如埠被占用)時WConverhpServer只發error事件而不拋錯, 於此轉為拋錯, 使該案失敗而非以錯誤之前提通過
//  srv: 通訊服務事件物件; getStartError(): 回傳啟動失敗之訊息字串(ready結算時啟動失敗之error事件已派發)
let waitServerReady = async (srv, getStartError) => {
    let b = await srv.ready
    if (b !== true) {
        throw new Error(`伺服端啟動失敗: ${getStartError()}`)
    }
}


export {
    waitServerReady
}
