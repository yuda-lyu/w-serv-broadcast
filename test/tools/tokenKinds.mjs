//前端token測試共用之輔助(不帶.test., 不被runner當測試檔)


//tokenKinds, getToken所得之各種值: value為該值, token為應送出之token, isWarn為opt.debug時應否提示
//  字串原樣, 有限數字轉為文字, 其餘視為沒有token; undefined與null為沒有token之正常表示(例如尚未登入), 不提示
let tokenKinds = () => {
    return [
        { name: '字串', value: 'tok', token: 'tok', isWarn: false },
        { name: '空字串', value: '', token: '', isWarn: false },
        { name: '純空白字串', value: ' ', token: ' ', isWarn: false },
        { name: '整數', value: 94821, token: '94821', isWarn: false },
        { name: '0', value: 0, token: '0', isWarn: false },
        { name: '負小數', value: -1.5, token: '-1.5', isWarn: false },
        { name: 'undefined', value: undefined, token: '', isWarn: false },
        { name: 'null', value: null, token: '', isWarn: false },
        { name: 'NaN', value: NaN, token: '', isWarn: true },
        { name: 'Infinity', value: Infinity, token: '', isWarn: true },
        { name: '布林', value: true, token: '', isWarn: true },
        { name: 'BigInt', value: 5n, token: '', isWarn: true },
        { name: 'Symbol', value: Symbol('s'), token: '', isWarn: true },
        { name: '物件', value: { a: 1 }, token: '', isWarn: true },
        { name: '陣列', value: ['tok'], token: '', isWarn: true },
        { name: '包裝字串', value: Object('tok'), token: '', isWarn: true },
        { name: '函數', value: () => 'tok', token: '', isWarn: true },
    ]
}


//genDefer, 由測試決定何時完成之Promise: resolve、reject使其完成, n為其then被呼叫(等候)之次數
let genDefer = () => {
    let r = { n: 0 }
    r.pm = new Promise((resolve, reject) => {
        r.resolve = resolve
        r.reject = reject
    })
    let org = r.pm.then
    r.pm.then = function(...args) {
        r.n++
        return org.apply(this, args)
    }
    return r
}


export { tokenKinds, genDefer }
