import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'


//checkEmitter, 是否為具names所列各函數之物件; 函數可繼承而來, 故方法全在原型上之類別實例(沒有自有可列舉鍵)亦為有效; null與讀取即拋錯者為false
//  兩端共用: iseobj須有自有可列舉鍵, 通訊物件只以其判定時, 此類實例會被當成未給
function checkEmitter(v, names) {
    try {
        return typeof v === 'object' && names.every((name) => isCallbackFun(v[name]))
    }
    catch (err) {
        return false
    }
}


export default checkEmitter
