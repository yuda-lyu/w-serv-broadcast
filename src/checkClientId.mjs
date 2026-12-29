import isestr from 'wsemi/src/isestr.mjs'


//CLIENT_ID_MAX, clientId之長度上限: 在線身分與佇列以clientId為鍵而留存至離線, 其長度須有界
const CLIENT_ID_MAX = 128


//checkClientId, 是否為有效之clientId: 原始字串且長度為1至128(以length計, 即UTF-16碼元數, 故一個表情符號多計為2以上); 不裁切、不去空白、不限字元種類
//  兩端共用: 伺服端不合者拒絕該次輪詢, 前端之通訊物件之clientId不合者視為未給而隨機產生
function checkClientId(v) {
    return isestr(v) && v.length <= CLIENT_ID_MAX
}


export default checkClientId
