import net from 'net'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'


//本檔為測試共用之輔助函式, 不含測試案例(檔名不帶.test., 不被mocha之test/*.test.mjs抓取)


//delay
let delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))


//advance, 以假時鐘(mock.timers, 須已enable)逐毫秒推進ms毫秒
//why: mock.timers.tick(n)一次推進n毫秒時, 時鐘先跳至終點, 其間新排定之計時器(如事件派發之1ms脫勾)排在終點之後而不執行, 且回呼內之Date.now()皆為終點值; 逐毫秒推進才與真實時間下之連鎖計時器一致
let advance = (ms) => {
    for (let i = 0; i < ms; i++) {
        mock.timers.tick(1)
    }
}


//waitFor, 至多等msMax毫秒直到fn()為真, 回傳最後之fn(); msMax只防懸置, 條件成立時立即返回
//why: 以固定時窗計算輪數之斷言於平行執行之負載下會因計時器延遲而少輪(flaky), 改為等條件成立
let waitFor = async (fn, msMax = 20000) => {
    let t0 = Date.now()
    while (!fn() && Date.now() - t0 < msMax) {
        await delay(10)
    }
    return fn()
}


//countTimeout, 目前行程之Timeout數(含setTimeout與setInterval), 供檢查計時器是否殘留
let countTimeout = () => {
    return process.getActiveResourcesInfo().filter((v) => v === 'Timeout').length
}


//trackTimers, 自呼叫起記錄其後建立之計時器(setTimeout與setInterval), live()回傳尚未觸發亦未清除者之數, 用畢須restore()
//why: countTimeout計全行程之計時器, 於非同步測試內隨他者增減: mocha於測試函數回傳Promise後才起該案之逾時計時器, 前一案留下之短暫計時器(如pollRaw之等待上限)亦可能於期間到期
let trackTimers = () => {
    let lives = new Set()
    let { setTimeout: st0, setInterval: si0, clearTimeout: ct0, clearInterval: ci0 } = globalThis
    globalThis.setTimeout = (fn, ms, ...args) => {
        let t = st0((...as) => {
            lives.delete(t)
            fn(...as)
        }, ms, ...args)
        lives.add(t)
        return t
    }
    globalThis.setInterval = (fn, ms, ...args) => {
        let t = si0(fn, ms, ...args)
        lives.add(t)
        return t
    }
    globalThis.clearTimeout = (t) => {
        lives.delete(t)
        ct0(t)
    }
    globalThis.clearInterval = (t) => {
        lives.delete(t)
        ci0(t)
    }
    return {
        live: () => lives.size,
        restore: () => {
            Object.assign(globalThis, { setTimeout: st0, setInterval: si0, clearTimeout: ct0, clearInterval: ci0 })
        },
    }
}


//captureConsole, 於執行fn期間記錄console指定方法之呼叫, 回傳各次呼叫之參數陣列
let captureConsole = async (fn, method = 'error') => {
    let calls = []
    let c0 = console[method]
    console[method] = (...args) => {
        calls.push(args)
    }
    try {
        await fn()
    }
    finally {
        console[method] = c0
    }
    return calls
}


//hasCall, console之呼叫中是否有任一參數之字串含text
let hasCall = (calls, text) => {
    return calls.some((args) => args.some((a) => String(a).includes(text)))
}


//getFreePort, 取一個目前無人監聽之埠: 以listen(0)由作業系統指派, 讀出實際埠後關閉, 回傳埠號
//why: 固定埠會與他行程(例如開發伺服器)衝突; WConverhpServer之port只收1至65535(0取預設8080)且不回報實際埠, 子行程亦須事先給埠, 故先取空埠再交給它
let getFreePort = () => new Promise((resolve, reject) => {
    let srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, () => {
        let { port } = srv.address()
        srv.close(() => resolve(port))
    })
})


//genConnector, 模擬前端通訊物件(evem建立之事件物件加execute), execute依輪次呼叫fnRound(n, func, input, cbProgress), n自1起算
let genConnector = (fnRound) => {
    let ev = evem()
    ev.nExec = 0
    ev.execute = (...args) => {
        ev.nExec++
        return fnRound(ev.nExec, ...args)
    }
    return ev
}


//recordClient, 記錄前端本套件之五種事件, 回傳{ list, of, count, seq }
//  error事件只記錄本套件之形狀{ msg, err }(物件), 通訊物件(如WConverhpClient)自身之字串error另記於others
let recordClient = (cli) => {
    let list = []
    let others = []
    for (let name of ['openOnce', 'open', 'missed', 'broadcast', 'error']) {
        cli.on(name, (...args) => {
            if (name === 'error' && (args[0] === null || typeof args[0] !== 'object')) {
                others.push(args[0])
                return
            }
            list.push({ ev: name, args })
        })
    }
    return {
        list,
        others,
        of: (name) => list.filter((v) => v.ev === name).map((v) => v.args[0]),
        count: (name) => list.filter((v) => v.ev === name).length,
        seq: () => list.map((v) => v.ev),
    }
}


//recordServer, 記錄伺服端本套件之進出事件, 回傳字串陣列(enter|id、leave|id、change|n)
let recordServer = (srv) => {
    let ms = []
    srv.on('clientEnter', (clientId) => {
        ms.push(`enter|${clientId}`)
    })
    srv.on('clientLeave', (clientId) => {
        ms.push(`leave|${clientId}`)
    })
    srv.on('clientChange', (num) => {
        ms.push(`change|${num}`)
    })
    return ms
}


//pollRaw, 模擬一次前端輪詢(與w-conver-hapi派發execute之參數形狀相同), 回傳promise: { resolve: v }、{ reject: v }或逾msWait未結算之{ unsettled: true }
let pollRaw = (srv, input, msWait = 30, func = '[sys:polling]') => {
    return new Promise((resolve) => {
        let done = false
        let pm = {
            resolve: (v) => {
                if (!done) {
                    done = true
                    resolve({ resolve: v })
                }
            },
            reject: (v) => {
                if (!done) {
                    done = true
                    resolve({ reject: v })
                }
            },
        }
        srv.emit('execute', func, input, pm)
        setTimeout(() => {
            if (!done) {
                done = true
                resolve({ unsettled: true })
            }
        }, msWait)
    })
}


//startPoll, 發出一次輪詢並記錄全部回覆(不設等待上限, 重複回覆亦記錄), 供斷言回覆之時點與次數
let startPoll = (srv, input, func = '[sys:polling]') => {
    let outs = []
    let pm = {
        resolve: (v) => {
            outs.push({ resolve: v })
        },
        reject: (v) => {
            outs.push({ reject: v })
        },
    }
    srv.emit('execute', func, input, pm)
    return outs
}


//flush, 排空微任務(以setImmediate讓出; 使用假時鐘之各案皆不替換setImmediate)
let flush = () => new Promise((resolve) => setImmediate(resolve))


//drive, 以假時鐘(mock.timers, 須已enable)逐毫秒推進並於每毫秒後排空微任務, 直到pm結算, 回傳pm
//why: advance為同步推進, 期間之await續行不會執行; 以await串接多個等待之情境須每毫秒讓出
let drive = async (pm) => {
    let st = { done: false }
    let settle = () => {
        st.done = true
    }
    pm.then(settle, settle)
    while (!st.done) {
        advance(1)
        await flush()
    }
    return pm
}


//genRevoked, 已撤銷之Proxy(包函數): typeof為function而任何讀取與呼叫皆拋錯, 故不可內插於訊息
let genRevoked = () => {
    let { proxy, revoke } = Proxy.revocable(() => {}, {})
    revoke()
    return proxy
}


//genBadFuns, typeof為function而不可作為使用端回呼者, 各項為[名稱, 值]
let genBadFuns = () => {
    return [
        ['async generator函數', async function* () {
            yield 1
        }],
        ['sync generator函數', function* () {
            yield 1
        }],
        ['已撤銷之Proxy', genRevoked()],
    ]
}


//Bus, 方法皆在原型上且狀態為私有欄位之事件物件: 沒有自有可列舉鍵, 亦無listenerCount
class Bus {
    #ls = new Map()

    on(name, fn) {
        this.#ls.set(name, [...(this.#ls.get(name) || []), fn])
        return this
    }

    off(name, fn) {
        this.#ls.set(name, (this.#ls.get(name) || []).filter((v) => v !== fn))
        return this
    }

    emit(name, ...args) {
        let fns = this.#ls.get(name) || []
        for (let fn of fns) {
            fn(...args)
        }
        return fns.length > 0
    }

    count(name) {
        return (this.#ls.get(name) || []).length
    }
}


//BusTagged, 同Bus而自訂Symbol.toStringTag
class BusTagged extends Bus {
    get [Symbol.toStringTag]() {
        return 'BusTagged'
    }
}


//genBuses, 有效而沒有自有可列舉鍵之事件物件, 各項為[名稱, 值]; execute有給者另掛於其原型(前端用)
let genBuses = (execute) => {
    return [Bus, BusTagged].map((C) => {
        class BusExec extends C {}
        if (execute !== undefined) {
            BusExec.prototype.execute = execute
        }
        return [C.name, new BusExec()]
    })
}


//genNoMethodBus, 沒有自有可列舉鍵而其原型缺key之事件物件
let genNoMethodBus = (key) => {
    class BusLack extends Bus {}
    BusLack.prototype.execute = () => Promise.resolve([])
    BusLack.prototype[key] = undefined
    return new BusLack()
}


//genBadOpts, 不是一般物件之opt, 各項為[名稱, 值]
let genBadOpts = () => {
    class Opt {}
    return [
        ['類別實例', new Opt()],
        ['Object.create(父物件)', Object.create({ timePolling: 50 })],
        ['空字串', ''],
        ['字串', 'abc'],
        ['數字', 1],
        ['false', false],
        ['陣列', []],
        ['函數', () => {}],
        ['Map', new Map()],
    ]
}


//genOkOpts, 視為未給或為一般物件之opt, 各項為[名稱, 值]
let genOkOpts = () => {
    return [
        ['undefined', undefined],
        ['null', null],
        ['{}', {}],
        ['Object.create(null)', Object.create(null)],
        ['包一般物件之Proxy', new Proxy({}, {})],
    ]
}


//withThrowGetter, 於opt加一個讀取即拋錯之鍵, 回傳opt
let withThrowGetter = (opt, key) => {
    Object.defineProperty(opt, key, {
        enumerable: true,
        get: () => {
            throw new Error('getter boom')
        },
    })
    return opt
}


//withCountGetter, 將opt之各鍵改為計次之存取器, 回傳{ opt, reads }, reads為各鍵被讀取之次數
let withCountGetter = (o) => {
    let opt = {}
    let reads = {}
    for (let [key, v] of Object.entries(o)) {
        reads[key] = 0
        Object.defineProperty(opt, key, {
            enumerable: true,
            configurable: true, //供其後改為他值
            get: () => {
                reads[key]++
                return v
            },
        })
    }
    return { opt, reads }
}


export {
    delay,
    advance,
    waitFor,
    startPoll,
    flush,
    drive,
    genRevoked,
    genBuses,
    genNoMethodBus,
    genBadFuns,
    genBadOpts,
    genOkOpts,
    withThrowGetter,
    withCountGetter,
    countTimeout,
    trackTimers,
    captureConsole,
    hasCall,
    getFreePort,
    genConnector,
    recordClient,
    recordServer,
    pollRaw
}
