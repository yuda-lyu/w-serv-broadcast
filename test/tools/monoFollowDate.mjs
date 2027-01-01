//monoFollowDate.mjs: 匯入即使performance.now跟隨Date.now, 供以node:test之mock.timers取代Date之測試使用
//  wsemi(晚於1.9.136)之alive、cache、cacheSt、debounce等以單調時鐘(performance.now)計算經過時間, 而mock.timers不取代它: 未跟隨者假時鐘推進後不會逾時
//  未啟用假時鐘時與原本相同(起點對齊原值), 故不還原
let p0 = performance.now()
let d0 = Date.now()
Object.defineProperty(performance, 'now', { value: () => p0 + (Date.now() - d0), configurable: true, writable: true })
