
/**
 * 將前端getToken所得之值轉為送出之token(固定鍵__sysToken__之值), 供輪詢使用; 上層另有帶token之請求者(例如w-serv-webdata)可共用, 使兩者送出者相同
 *
 * 字串原樣, 有限數字轉為文字, 其餘視為沒有token而為空字串: 不可原值送出, undefined之欄位於傳輸時消失, 物件等則使伺服端與前端對同一值之解讀不同
 *
 * @param {*} v 輸入getToken所得之值(Promise者為其結果), 可為任意值
 * @returns {String} 回傳token, 沒有者為空字串
 */
function cvToken(v) {
    if (typeof v === 'string') {
        return v
    }
    if (typeof v === 'number' && Number.isFinite(v)) {
        return String(v)
    }
    return ''
}


export default cvToken
