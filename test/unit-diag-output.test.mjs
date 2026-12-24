import assert from 'assert'
import { inspect } from 'node:util'
import evem from 'wsemi/src/evem.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { captureConsole, genRevoked, withThrowGetter, trackTimers, waitFor, flush } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約(排程第158項, 規格: dspec/診斷輸出與遮罩.md D1、D2、D3、D4): 本套件之診斷輸出(console.error、console.log)一律經wsemi之getDiag之一致介面:
//  預設只輸出固定標籤與安全摘要{ src, name, fn, reason, errType, errCode }, 不含error事件內容之值(err可能含token或使用者識別);
//  opt.logDetail===true時輸出遮罩後之細節; opt.funLog(label, safe, detail)給予時診斷輸出只交給它(不寫console);
//  憑證樣式與token(伺服端輪詢輸入之__sysToken__、前端getToken所得)於細節中遮罩為***;
//  有error監聽者時照常發error事件(內容{ msg, err }為原值, 不遮罩, 不輸出診斷)
//另(兩端JSDoc): opt.logDetail與opt.funLog給了而型別不對或讀取拋錯者視為未給、取預設, 不拋錯, opt.debug恰為true時各提示一次(規格: dspec/輸入參數之檢測機制.md V5、F1);
//  伺服端未提供opt.verifyPolling時, 建構完成後提示恰一次, 不受opt.debug與opt.logDetail影響; 只提示, 仍放行
//
//同步方式: 以兩端opt.onTrace之deliver事件為同步點(診斷輸出與其同一堆疊內發生, 續行之程式於堆疊結束後執行), 不以固定等待


//made, 登記之實體(兩端), 於afterEach一律停止(停止可重複呼叫), 使斷言失敗時不殘留計時器; reg為登記並回傳該實體
let made = []
let reg = (inst) => {
    made.push(inst)
    return inst
}

//SECRET, 模擬token或使用者識別(出現在錯誤值內)
const SECRET = 'tok-Zq83mXk2'

//genPm, 模擬w-conver-hapi傳入execute監聽器之回覆通道
let genPm = (opt = {}) => {
    return {
        resolve: opt.resolve || (() => {}),
        reject: opt.reject || (() => {}),
    }
}

//poll, 模擬一次前端輪詢: 與w-conver-hapi派發execute之參數形狀相同(func, input, pm)
let poll = (srv, input, pm = genPm()) => {
    srv.emit('execute', '[sys:polling]', input, pm)
}

//genConnector, 模擬前端通訊物件: execute依給定之函數回應
let genConnector = (execute) => {
    let ev = evem()
    ev.execute = execute
    return ev
}

//dump, console呼叫之全部參數(含Error之message與stack)轉為單一字串, 供檢查是否含有不應輸出之值
let dump = (calls) => {
    return calls.map((args) => args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 6 }))).join(' ')).join('\n')
}

//labels, 各次呼叫之第1參數(標籤)
let labels = (calls) => calls.map((args) => args[0])

//MSG_NO_VERIFY, 伺服端未設驗證之啟動提示與其安全摘要
const MSG_NO_VERIFY = '[w-serv-broadcast] no verification is set, anyone who can connect can use this service; set opt.verifyPolling to require it'
const SAFE_NO_VERIFY = { fn: 'w-serv-broadcast', reason: 'noVerifyPolling' }

//captureAll, 於執行fn期間記錄console之error、warn、log, 回傳{ error, warn, log }
let captureAll = async (fn) => {
    let r = {}
    r.error = await captureConsole(async () => {
        r.warn = await captureConsole(async () => {
            r.log = await captureConsole(fn, 'log')
        }, 'warn')
    }, 'error')
    return r
}

//badCases, logDetail與funLog給了而無效之各種值, 各項為[名稱, 鍵, 加上該鍵之函數, 原因]
let badCases = () => {
    let cases = []
    let push = (key, name, v) => {
        cases.push([`${key}為${name}`, key, (opt) => Object.assign(opt, { [key]: v }), 'invalid'])
    }
    for (let v of ['true', 1, 0, '', {}, [], Object(true)]) {
        push('logDetail', `${typeof v} ${JSON.stringify(v)}`, v)
    }
    for (let v of ['fn', 1, {}, [], true]) {
        push('funLog', `${typeof v} ${JSON.stringify(v)}`, v)
    }
    for (let key of ['logDetail', 'funLog']) {
        cases.push([`${key}讀取即拋錯`, key, (opt) => withThrowGetter(opt, key), 'unreadable'])
    }
    return cases
}

//hintOf, opt.debug為true時之提示全文
let hintOf = (side, key) => {
    let desc = key === 'logDetail' ? 'must be a boolean, using default false' : 'must be a function, using default none'
    return `[w-serv-broadcast ${side}] invalid opt.${key}: ${desc}`
}

//sides, 兩端各以同一組案驗證: build(opt)建構並使其發生一則err含SECRET之error(無error監聽者), 回傳可停止之實體
let sides = {
    WServBroadcastServer: {
        build: (opt) => {
            opt.verifyPolling = () => `denied for ${SECRET}`
            let srv = reg(WServBroadcastServer(evem(), opt))
            poll(srv, { clientId: 'c1', __sysToken__: SECRET })
            return srv
        },
        label: '[w-serv-broadcast] [sys:polling] permission denied',
        safe: { src: 'error', errType: 'string' },
    },
    WServBroadcastClient: {
        build: (opt) => {
            opt.timePolling = 60000 //只發首輪
            return reg(WServBroadcastClient(genConnector(() => Promise.reject(`conn failed ${SECRET}`)), opt)) // eslint-disable-line prefer-promise-reject-errors
        },
        label: '[w-serv-broadcast] [sys:polling] error',
        safe: { src: 'error', errType: 'string' },
    },
}


describe('diagnostic output (getDiag)', function() {

    afterEach(function() {
        made.forEach((inst) => {
            inst.clearBroadcast()
        })
        made.length = 0
    })

    describe('server: 預設只輸出安全摘要', function() {

        it('無error監聽者, verifyPolling拒絕(回傳值含token): 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace, verifyPolling: () => `denied for ${SECRET}` })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`) //契約: 一則error一次輸出
            assert.ok(!dump(calls).includes(SECRET), `不得輸出err之值, 實得: ${dump(calls)}`) //契約D2: 預設不輸出資料值
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] [sys:polling] permission denied']) //契約: 標籤為固定詞彙
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'string' }) //契約: 摘要為{ src, errType }
            assert.strict.equal(calls[0].length, 2) //契約: 無第3參數(不含值)
        })

        it('無error監聽者, verifyPolling拋錯(含token): 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                verifyPolling: () => {
                    throw new Error(`lookup failed for ${SECRET}`)
                },
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`)
            assert.ok(!dump(calls).includes(SECRET), `不得輸出err之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] [sys:polling] verifyPolling error'])
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'Error' })
        })

        it('無error監聽者, 輪詢處理失敗: 只輸出標籤與摘要(含errCode白名單)', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1' }, genPm({
                    resolve: () => {
                        let e = new Error(`write failed ${SECRET}`)
                        e.code = 'ECONNRESET'
                        throw e
                    },
                }))
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.ok(!dump(calls).includes(SECRET), `不得輸出err之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] [sys:polling] error'])
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'Error', errCode: 'ECONNRESET' }) //契約: errCode只收白名單內之代碼
        })

        it('監聽器拋錯且無error監聽者(停止前): 只輸出標籤與摘要, 恰一次(不重複輸出原值)', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace })
            srv.on('clientEnter', () => {
                throw new Error(`boom ${SECRET}`)
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1' })
                await tr.wait({ type: 'deliver', name: 'clientEnter', ok: false })
            })
            srv.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`) //契約: 一次拋錯一次輸出
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2: 無error監聽者時原由wsemi之evEmit輸出原值, 改由本套件輸出摘要
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] listener of event[clientEnter] error'])
            assert.deepStrictEqual(calls[0][1], { src: 'listener', name: 'clientEnter', errType: 'Error' })
            assert.deepStrictEqual(tr.of({ type: 'report' }).map((e) => [e.src, e.name, e.via]), [['listener', 'clientEnter', 'console']]) //契約: 觀察回調之report為via=console
        })

        it('停止後之監聽器拋錯(補發之clientLeave): 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace })
            srv.on('clientLeave', () => {
                throw new Error(`boom ${SECRET}`)
            })
            poll(srv, { clientId: 'c1' })
            await tr.wait({ type: 'deliver', name: 'clientEnter' })
            let calls = await captureConsole(async () => {
                srv.clearBroadcast()
                await tr.wait({ type: 'deliver', name: 'clientLeave', ok: false })
            })
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] listener of event[clientLeave] error'])
            assert.deepStrictEqual(calls[0][1], { src: 'listener', name: 'clientLeave', errType: 'Error' })
        })

        it('error監聽器自身拋錯: 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace })
            srv.on('error', () => {
                throw new Error(`boom-error ${SECRET}`)
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1' }, genPm({
                    resolve: () => {
                        throw new Error('resolve failed')
                    },
                }))
                await tr.wait({ type: 'deliver', name: 'error', ok: false })
            })
            srv.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`)
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] listener of event[error] error'])
            assert.deepStrictEqual(calls[0][1], { src: 'listener', name: 'error', errType: 'Error' })
            assert.deepStrictEqual(tr.of({ type: 'report' }).map((e) => [e.src, e.name, e.via]), [['listener', 'error', 'console']]) //契約: error監聽器拋錯之通報為via=console
        })

        it('監聽器拋錯而error監聽器亦拋錯: 兩者皆只輸出摘要, 先通報error監聽器再通報原事件', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace })
            srv.on('clientEnter', () => {
                throw new Error(`boom-enter ${SECRET}`)
            })
            srv.on('error', () => {
                throw new Error(`boom-error ${SECRET}`)
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1' })
                await tr.wait({ type: 'report', src: 'listener', name: 'clientEnter', via: 'event' })
            })
            srv.clearBroadcast()
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] listener of event[error] error']) //契約: error監聽器之拋錯以診斷輸出
            assert.deepStrictEqual(tr.of({ type: 'report' }).map((e) => [e.src, e.name, e.via]), [['listener', 'error', 'console'], ['listener', 'clientEnter', 'event']])
        })

        it('派發函數內部失敗(事件物件之listenerCount拋錯): 不外拋, 只輸出標籤與摘要(不交給wsemi輸出原值)', async function() {
            let tr = genTracer()
            let ev = evem()
            ev.listenerCount = () => {
                throw new Error(`listenerCount failed ${SECRET}`)
            }
            let srv = WServBroadcastServer(ev, { onTrace: tr.onTrace })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1' }, genPm({
                    resolve: () => {
                        throw new Error('resolve failed')
                    },
                }))
                await tr.wait({ type: 'report', src: 'error', msg: 'internal error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`)
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D4: 內部失敗不外拋至evEmit(其以console.error輸出原值)
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] internal error'])
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'Error' })
        })

        it('有error監聽者時照常發error事件(內容為原值), 不輸出診斷', async function() {
            let tr = genTracer()
            let errHook = new Error(`lookup failed for ${SECRET}`)
            let srv = WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                verifyPolling: () => {
                    throw errHook
                },
            })
            let errs = []
            srv.on('error', (e) => {
                errs.push(e)
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'deliver', name: 'error' })
            })
            srv.clearBroadcast()
            assert.deepStrictEqual(calls, []) //契約: 有監聽者時不輸出
            assert.strict.equal(errs.length, 1)
            assert.strict.equal(errs[0].msg, '[sys:polling] verifyPolling error') //契約: error事件之msg不變
            assert.strict.equal(errs[0].err, errHook) //契約: error事件之err為原值(身分不變, 不遮罩)
        })

    })

    describe('server: logDetail與funLog', function() {

        it('opt.logDetail為true: 輸出遮罩後之細節(token與憑證樣式為***)', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                logDetail: true,
                verifyPolling: () => {
                    throw new Error(`lookup failed for ${SECRET} with Authorization: Bearer abcd1234efgh5678`)
                },
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`)
            let s = dump(calls)
            assert.ok(s.includes('lookup failed for'), `logDetail應含錯誤細節, 實得: ${s}`) //契約D2: logDetail還原細節
            assert.ok(!s.includes(SECRET), `token須遮罩, 實得: ${s}`) //契約D3: 輪詢輸入之__sysToken__遮罩
            assert.ok(!s.includes('abcd1234efgh5678'), `憑證樣式須遮罩, 實得: ${s}`) //契約D3: Bearer憑證遮罩
            assert.ok(s.includes('***'), `應以***取代, 實得: ${s}`)
            assert.strict.equal(calls[0][0], '[w-serv-broadcast] [sys:polling] verifyPolling error') //契約: 標籤不變
        })

        it('opt.logDetail為false: 同預設(只輸出摘要)', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace, logDetail: false, verifyPolling: () => `denied for ${SECRET}` })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.ok(!dump(calls).includes(SECRET))
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'string' })
        })

        it('opt.funLog: 診斷輸出只交給它(label, safe, detail), 不寫console; detail已遮罩', async function() {
            let tr = genTracer()
            let logs = []
            let srv = WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                funLog: (...args) => {
                    logs.push(args)
                },
                verifyPolling: () => `denied for ${SECRET}`,
            })
            let calls = await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.deepStrictEqual(calls, []) //契約: 給予funLog時不寫console
            assert.strict.equal(logs.length, 1)
            assert.strict.equal(logs[0].length, 3)
            assert.strict.equal(logs[0][0], '[w-serv-broadcast] [sys:polling] permission denied')
            assert.deepStrictEqual(logs[0][1], { src: 'error', errType: 'string' })
            assert.ok(String(logs[0][2]).includes('denied for'), `funLog應收到細節, 實得: ${String(logs[0][2])}`) //契約D2: funLog取細節
            assert.ok(!String(logs[0][2]).includes(SECRET), `細節之token須遮罩, 實得: ${String(logs[0][2])}`) //契約D3
        })

        it('opt.funLog帶noDetail: 只收label與safe兩引數', async function() {
            let tr = genTracer()
            let logs = []
            let funLog = (...args) => {
                logs.push(args)
            }
            funLog.noDetail = true
            let srv = WServBroadcastServer(evem(), { onTrace: tr.onTrace, funLog, verifyPolling: () => `denied for ${SECRET}` })
            await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET })
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.strict.equal(logs.length, 1)
            assert.strict.equal(logs[0].length, 2) //契約: noDetail之funLog不收細節
        })

        it('opt.funLog拋錯: 不影響本套件之流程(停止與回覆照常)', async function() {
            let tr = genTracer()
            let rejects = []
            let srv = WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                funLog: () => {
                    throw new Error('funLog failed')
                },
                verifyPolling: () => false,
            })
            await captureConsole(async () => {
                poll(srv, { clientId: 'c1', __sysToken__: SECRET }, genPm({ reject: (m) => rejects.push(m) }))
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            srv.clearBroadcast()
            assert.deepStrictEqual(rejects, ['[sys:polling] permission denied']) //契約D4: 診斷輸出之失敗不影響被測功能
        })

        it('長度超過上限而被拒絕之token、因滿額而被拒絕之輪詢之token皆不記入遮罩清單; 等於上限者記入', async function() {
            let long = 'Q'.repeat(16385)
            let full = 'F'.repeat(100)
            let max = 'R'.repeat(16384)
            let tr = genTracer()
            let logs = []
            let rejects = []
            let srv = reg(WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                maxClients: 1,
                funLog: (...args) => {
                    logs.push(args)
                },
                verifyPolling: (input) => {
                    if (input.fail) {
                        throw new Error(`values: ${long} ${full} ${max}`)
                    }
                    return true
                },
            }))
            let pm = genPm({ reject: (m) => rejects.push(m) })
            poll(srv, { clientId: 'c1', __sysToken__: max }, pm)
            await tr.wait({ type: 'deliver', name: 'clientEnter' })
            poll(srv, { clientId: 'c1', __sysToken__: long }, pm)
            poll(srv, { clientId: 'c2', __sysToken__: full }, pm)
            assert.deepStrictEqual(rejects, ['[sys:polling] invalid token', '[sys:polling] too many clients']) //前提: 兩者皆已被拒絕
            poll(srv, { clientId: 'c1', fail: true }, pm)
            await tr.wait({ type: 'report', src: 'error', via: 'console' })
            srv.clearBroadcast()
            let s = String(logs[0][2])
            assert.ok(s.includes(long), '被拒絕之過長token不記入清單') //契約: 過長者於記入之前拒絕, 清單之大小有界
            assert.ok(s.includes(full), '因滿額被拒絕者之token不記入清單') //契約: 名額之判斷先於記住token
            assert.ok(!s.includes(max) && s.includes('***'), '等於上限之token照常遮罩') //契約D3: 輪詢輸入之__sysToken__遮罩
        })

        it('遮罩清單至多64個: 第65個不同之token記入時淘汰最舊者', async function() {
            let tr = genTracer()
            let logs = []
            let srv = reg(WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                funLog: (...args) => {
                    logs.push(args)
                },
                verifyPolling: (input) => {
                    if (input.fail) {
                        throw new Error('values: tok-first-00 tok-01-xxxx tok-64-xxxx')
                    }
                    return true
                },
            }))
            poll(srv, { clientId: 'c1', __sysToken__: 'tok-first-00' })
            for (let i = 1; i <= 64; i++) {
                poll(srv, { clientId: 'c1', __sysToken__: `tok-${String(i).padStart(2, '0')}-xxxx` })
            }
            poll(srv, { clientId: 'c1', fail: true })
            await tr.wait({ type: 'report', src: 'error', via: 'console' })
            assert.strict.equal(logs.length, 1)
            assert.strict.equal(logs[0][2].message, 'values: tok-first-00 *** ***') //契約: 只留最近64個不同之token(清單之大小有界), 其內者皆遮罩
        })

        it('100個帶不同token之輪詢同時被拒絕: 各則細節中自己之token皆遮罩, 回覆拋錯與error監聽器拋錯者亦同', async function() {
            //契約D3: 派發晚1ms, 其間記入之其他token不得使先被拒絕者之token失去遮罩(清單至多64個)
            for (let mode of ['reject', 'value', 'reply', 'listener']) {
                let logs = []
                let ev = evem()
                let settles = []
                let srv = reg(WServBroadcastServer(ev, {
                    funLog: (...args) => {
                        logs.push(args)
                    },
                    verifyPolling: (input) => {
                        return new Promise((resolve, reject) => {
                            settles.push(() => {
                                let msg = `lookup failed for ${input.__sysToken__}`
                                if (mode === 'reject') {
                                    reject(new Error(msg))
                                    return
                                }
                                resolve(mode === 'reply' ? true : msg)
                            })
                        })
                    },
                }))
                if (mode === 'listener') {
                    ev.on('error', (e) => {
                        throw new Error(e.err)
                    })
                }
                for (let i = 0; i < 100; i++) {
                    let token = `own-token-${String(i).padStart(3, '0')}`
                    if (mode === 'reply') {
                        ev.emit('execute', '[sys:polling]', { clientId: `c${i}`, __sysToken__: token }, {
                            resolve: () => {
                                throw new Error(`lookup failed for ${token}`)
                            },
                            reject: () => {},
                        })
                    }
                    else {
                        poll(srv, { clientId: `c${i}`, __sysToken__: token })
                    }
                }
                await flush()
                assert.strict.equal(settles.length, 100, `${mode}: 前提為全部在途`)
                settles.forEach((f) => f())
                assert.ok(await waitFor(() => logs.length >= 100), `${mode}: 應各輸出一則, 實得${logs.length}`)
                let details = logs.map((v) => (typeof v[2] === 'string' ? v[2] : v[2].message))
                assert.strict.deepEqual(details, new Array(100).fill('lookup failed for ***'), mode)
                srv.clearBroadcast()
            }
        })

        it('驗證期間另有63、64、200個不同token之輪詢: 其後拋錯或回傳字串而拒絕者, 細節中自己之token仍遮罩', async function() {
            for (let n of [63, 64, 200]) {
                for (let mode of ['reject', 'value']) {
                    let settle = null
                    let logs = []
                    let srv = reg(WServBroadcastServer(evem(), {
                        funLog: (...args) => {
                            logs.push(args)
                        },
                        verifyPolling: (input) => {
                            if (input.clientId !== 'a') {
                                return false
                            }
                            return new Promise((resolve, reject) => {
                                settle = () => {
                                    if (mode === 'reject') {
                                        reject(new Error(`lookup failed for ${SECRET}`))
                                        return
                                    }
                                    resolve(`lookup failed for ${SECRET}`)
                                }
                            })
                        },
                    }))
                    poll(srv, { clientId: 'a', __sysToken__: SECRET })
                    for (let i = 0; i < n; i++) {
                        poll(srv, { clientId: `z${i}`, __sysToken__: `other-token-${i}` })
                    }
                    await flush()
                    settle()
                    assert.ok(await waitFor(() => logs.length === n + 1), `${mode} ${n}: 應各輸出一則`)
                    let details = logs.map((v) => v[2]).filter((v) => v !== false).map((v) => mode === 'reject' ? v.message : v)
                    assert.deepStrictEqual(details, ['lookup failed for ***'], `${mode} ${n}`) //契約D3: 不因其間其他輪詢之token而使自己之token自清單淘汰
                    srv.clearBroadcast()
                }
            }
        })

        it('未提供verifyPolling者, 輪詢輸入之token亦遮罩', async function() {
            let tr = genTracer()
            let logs = []
            let srv = reg(WServBroadcastServer(evem(), {
                onTrace: tr.onTrace,
                funLog: (...args) => {
                    logs.push(args)
                },
            }))
            poll(srv, { clientId: 'c1', __sysToken__: SECRET }, genPm({
                resolve: () => {
                    throw new Error(`write failed for ${SECRET}`)
                },
            }))
            await tr.wait({ type: 'report', src: 'error', via: 'console' })
            assert.deepStrictEqual(logs.map((v) => v[0]), [MSG_NO_VERIFY, '[w-serv-broadcast] [sys:polling] error'])
            assert.strict.equal(logs[1][2].message, 'write failed for ***') //契約D3: 有無鉤子皆遮罩
        })

        it('建構提示(instWConverServer非有效物件): 預設仍console.log原文; 給予funLog時只交給它', async function() {
            let calls = await captureConsole(async () => {
                let srv = WServBroadcastServer(null)
                srv.clearBroadcast()
            }, 'log')
            assert.deepStrictEqual(calls, [['instWConverServer is not an effective object, and set instWConverServer to an EventEmitter']]) //契約: 預設輸出不變
            let logs = []
            let calls2 = await captureConsole(async () => {
                let srv = WServBroadcastServer(null, { funLog: (...args) => logs.push(args) })
                srv.clearBroadcast()
            }, 'log')
            assert.deepStrictEqual(calls2, []) //契約D1: 診斷輸出一律經diag, 給予funLog時不寫console
            assert.deepStrictEqual(logs.map((v) => v[0]), ['instWConverServer is not an effective object, and set instWConverServer to an EventEmitter', MSG_NO_VERIFY]) //契約: 原有提示照舊, 另加未設驗證之提示
        })

    })

    describe('client: 預設只輸出安全摘要', function() {

        it('無error監聽者, getToken拋錯(含token): 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), {
                timePolling: 50,
                onTrace: tr.onTrace,
                getToken: () => {
                    throw new Error(`token store failed ${SECRET}`)
                },
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            cli.clearBroadcast()
            assert.ok(calls.length >= 1)
            assert.ok(!dump(calls).includes(SECRET), `不得輸出err之值, 實得: ${dump(calls)}`) //契約D2
            assert.strict.equal(calls[0][0], '[w-serv-broadcast] [sys:polling] error')
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'Error' })
            assert.strict.equal(calls[0].length, 2)
        })

        it('無error監聽者, 回應不合協定(回應原值含token): 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve({ token: SECRET })), { timePolling: 50, onTrace: tr.onTrace })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            cli.clearBroadcast()
            assert.ok(!dump(calls).includes(SECRET), `不得輸出err之值, 實得: ${dump(calls)}`) //契約D2: err為回應原值
            assert.deepStrictEqual(calls[0][1], { src: 'error', errType: 'object' })
        })

        it('監聽器拋錯且無error監聽者(停止前): 只輸出標籤與摘要, 恰一次', async function() {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([{ mode: 'broadcast', data: 'x' }])), { timePolling: 50, onTrace: tr.onTrace })
            cli.on('broadcast', () => {
                throw new Error(`boom ${SECRET}`)
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'deliver', name: 'broadcast', ok: false })
            })
            cli.clearBroadcast()
            assert.strict.equal(calls.length, 1, `應恰輸出一次, 實得: ${dump(calls)}`)
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] listener of event[broadcast] error'])
            assert.deepStrictEqual(calls[0][1], { src: 'listener', name: 'broadcast', errType: 'Error' })
        })

        it('停止後之監聽器拋錯: 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), { timePolling: 50, onTrace: tr.onTrace })
            cli.on('openOnce', () => {
                cli.clearBroadcast() //於監聽器內停止, 其後拋錯屬停止後
                throw new Error(`boom ${SECRET}`)
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'deliver', name: 'openOnce', ok: false })
            })
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2
            assert.deepStrictEqual(labels(calls), ['[w-serv-broadcast] listener of event[openOnce] error'])
            assert.deepStrictEqual(calls[0][1], { src: 'listener', name: 'openOnce', errType: 'Error' })
        })

        it('error監聽器自身拋錯: 只輸出標籤與摘要', async function() {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.reject(new Error('conn failed'))), { timePolling: 50, onTrace: tr.onTrace })
            cli.on('error', () => {
                throw new Error(`boom-error ${SECRET}`)
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'deliver', name: 'error', ok: false })
            })
            cli.clearBroadcast()
            assert.ok(!dump(calls).includes(SECRET), `不得輸出所拋之值, 實得: ${dump(calls)}`) //契約D2
            assert.strict.equal(calls[0][0], '[w-serv-broadcast] listener of event[error] error')
            assert.deepStrictEqual(calls[0][1], { src: 'listener', name: 'error', errType: 'Error' })
        })

        it('有error監聽者時照常發error事件(內容為原值), 不輸出診斷', async function() {
            let tr = genTracer()
            let errConn = new Error(`conn failed ${SECRET}`)
            let cli = WServBroadcastClient(genConnector(() => Promise.reject(errConn)), { timePolling: 50, onTrace: tr.onTrace })
            let errs = []
            cli.on('error', (e) => {
                errs.push(e)
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'deliver', name: 'error' })
            })
            cli.clearBroadcast()
            assert.deepStrictEqual(calls, []) //契約: 有監聽者時不輸出
            assert.strict.equal(errs[0].err, errConn) //契約: error事件之err為原值(身分不變, 不遮罩)
        })

    })

    describe('client: logDetail與funLog', function() {

        it('opt.logDetail為true: 輸出遮罩後之細節(getToken所得之token為***)', async function() {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.reject(new Error(`rejected token ${SECRET}`))), {
                timePolling: 50,
                onTrace: tr.onTrace,
                logDetail: true,
                getToken: () => SECRET,
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            cli.clearBroadcast()
            let s = dump(calls)
            assert.ok(s.includes('rejected token'), `logDetail應含錯誤細節, 實得: ${s}`) //契約D2
            assert.ok(!s.includes(SECRET), `token須遮罩, 實得: ${s}`) //契約D3: getToken所得之token遮罩
            assert.ok(s.includes('***'), `應以***取代, 實得: ${s}`)
        })

        it('opt.funLog: 診斷輸出只交給它(label, safe, detail), 不寫console', async function() {
            let tr = genTracer()
            let logs = []
            let cli = WServBroadcastClient(genConnector(() => Promise.reject(new Error(`rejected token ${SECRET}`))), {
                timePolling: 50,
                onTrace: tr.onTrace,
                getToken: () => SECRET,
                funLog: (...args) => {
                    logs.push(args)
                },
            })
            let calls = await captureConsole(async () => {
                await tr.wait({ type: 'report', src: 'error', via: 'console' })
            })
            cli.clearBroadcast()
            assert.deepStrictEqual(calls, []) //契約: 給予funLog時不寫console
            assert.ok(logs.length >= 1)
            assert.strict.equal(logs[0].length, 3)
            assert.strict.equal(logs[0][0], '[w-serv-broadcast] [sys:polling] error')
            assert.deepStrictEqual(logs[0][1], { src: 'error', errType: 'Error' })
            assert.ok(String(logs[0][2]).includes('rejected token'), `funLog應收到細節, 實得: ${String(logs[0][2])}`)
            assert.ok(!String(logs[0][2]).includes(SECRET), `細節之token須遮罩, 實得: ${String(logs[0][2])}`) //契約D3
        })

    })

    describe('server: 未提供verifyPolling之啟動提示', function() {

        //noHookOpts, 視為未提供之各種寫法
        let noHookOpts = [
            ['opt未給', () => undefined],
            ['opt為null', () => null],
            ['空物件', () => ({})],
            ['undefined', () => ({ verifyPolling: undefined })],
            ['null', () => ({ verifyPolling: null })],
            ['拼錯鍵名', () => ({ verifypolling: () => true })],
        ]

        it('未提供、null、拼錯鍵名: console.warn恰一次, 內容為固定標籤與摘要; 仍照常放行', async function() {
            for (let [name, genOpt] of noHookOpts) {
                let outs = []
                let calls = await captureAll(async () => {
                    let srv = reg(WServBroadcastServer(evem(), genOpt()))
                    poll(srv, { clientId: 'c1' }, genPm({ resolve: (v) => outs.push(v) }))
                    srv.clearBroadcast()
                })
                assert.deepStrictEqual(calls, { error: [], warn: [[MSG_NO_VERIFY, SAFE_NO_VERIFY]], log: [] }, name) //契約: 建構完成後明顯提示恰一次
                assert.deepStrictEqual(outs, [[]], `${name}: 仍放行`) //契約: 只提示, 不改放行
            }
        })

        it('不受opt.debug與opt.logDetail影響; funLog給了而非函數者寫console.warn', async function() {
            for (let opt of [{ debug: false }, { debug: true }, { logDetail: true }, { logDetail: false }, { debug: true, logDetail: true }, { funLog: 1 }]) {
                let calls = await captureAll(async () => {
                    reg(WServBroadcastServer(evem(), opt)).clearBroadcast()
                })
                assert.deepStrictEqual(calls, { error: [], warn: [[MSG_NO_VERIFY, SAFE_NO_VERIFY]], log: [] }, JSON.stringify(opt)) //契約: 次數與內容不隨兩者改變
            }
        })

        it('給予funLog時只交給它, 於建構子全部步驟完成後才呼叫; funLog拋錯不影響建構', async function() {
            let ev = evem()
            let logs = []
            let states = []
            let tk = trackTimers()
            let calls = null
            try {
                calls = await captureAll(async () => {
                    reg(WServBroadcastServer(ev, {
                        funLog: (...args) => {
                            logs.push(args)
                            states.push([typeof ev.clearBroadcast, ev.listenerCount('execute'), tk.live()])
                        },
                    })).clearBroadcast()
                })
            }
            finally {
                tk.restore()
            }
            assert.deepStrictEqual(calls, { error: [], warn: [], log: [] }) //契約: 給予funLog時不寫console
            assert.deepStrictEqual(logs, [[MSG_NO_VERIFY, SAFE_NO_VERIFY]])
            assert.deepStrictEqual(states, [['function', 1, 1]]) //契約: 全部步驟(掛載屬性、註冊監聽、建立修剪計時器)完成後才提示

            let outs = []
            let srv = reg(WServBroadcastServer(evem(), {
                funLog: () => {
                    throw new Error('funLog failed')
                },
            }))
            poll(srv, { clientId: 'c1' }, genPm({ resolve: (v) => outs.push(v) }))
            srv.clearBroadcast()
            assert.deepStrictEqual(outs, [[]]) //契約D4: 診斷輸出之失敗不影響被測功能
        })

        it('給了鉤子者, 以及建構拋錯者, 皆不提示', async function() {
            let evBadEmit = evem()
            evBadEmit.emit = genRevoked()
            let evThrowOn = evem()
            evThrowOn.on = () => {
                throw new Error('on boom')
            }
            let logs = []
            let funLog = (...args) => {
                logs.push(args)
            }
            let fails = [
                ['emit不可用', evBadEmit, { funLog }],
                ['opt非一般物件', evem(), []],
                ['verifyPolling非函數', evem(), { funLog, verifyPolling: 1 }],
                ['verifyPolling讀取拋錯', evem(), withThrowGetter({ funLog }, 'verifyPolling')],
                ['指派屬性失敗', Object.preventExtensions(evem()), { funLog }],
                ['註冊監聽失敗', evThrowOn, { funLog }],
            ]
            let calls = await captureAll(async () => {
                reg(WServBroadcastServer(evem(), { funLog, verifyPolling: () => true })).clearBroadcast()
                for (let [name, ev, opt] of fails) {
                    assert.throws(() => reg(WServBroadcastServer(ev, opt)), Error, name) //契約成立時建構即拋錯而不會登記
                }
            })
            assert.deepStrictEqual(logs, []) //契約: 已設驗證者與建構失敗者不提示
            assert.deepStrictEqual(calls, { error: [], warn: [], log: [] })
        })

    })

    describe('opt.logDetail與opt.funLog給錯者視為未給(建構期)', function() {

        beforeEach(function() {
            getOptReader.resetWarned() //同一鍵每行程只提示一次, 各案前重設
        })

        for (let [side, { build, label, safe }] of Object.entries(sides)) {

            it(`${side}: 型別不對或讀取拋錯者建構成功而取預設(只輸出標籤與安全摘要至console); opt.debug未恰為true者不提示`, async function() {
                for (let [name, key, add] of badCases()) {
                    for (let debug of [undefined, 'true', 1]) {
                        let tr = genTracer()
                        let calls = await captureAll(async () => {
                            let inst = build(add({ onTrace: tr.onTrace, debug }))
                            await tr.wait({ type: 'report', src: 'error', via: 'console' })
                            inst.clearBroadcast()
                        })
                        assert.deepStrictEqual(calls, { error: [[label, safe]], warn: [], log: [] }, `${name}, debug為${String(debug)}, 鍵${key}`) //契約: 視為未給(logDetail為false, funLog為無), 不拋錯亦不提示
                    }
                }
            })

            it(`${side}: opt.debug為true時每鍵恰提示一則(console.warn), 全文固定; 其餘行為同預設`, async function() {
                for (let [name, key, add] of badCases()) {
                    getOptReader.resetWarned()
                    let tr = genTracer()
                    let calls = await captureAll(async () => {
                        let inst = build(add({ onTrace: tr.onTrace, debug: true }))
                        await tr.wait({ type: 'report', src: 'error', via: 'console' })
                        inst.clearBroadcast()
                    })
                    assert.deepStrictEqual(calls, { error: [[label, safe]], warn: [[hintOf(side, key)]], log: [] }, name) //契約: 提示只含鍵名與種類描述
                }
            })

            it(`${side}: funLog有效而logDetail無效時, 提示只交給funLog(第2引數為{ fn, reason, key }); 同一端連續建構兩次仍只一則`, async function() {
                for (let [name, key, add, reason] of badCases().filter((v) => v[1] === 'logDetail')) {
                    getOptReader.resetWarned()
                    let logs = []
                    let calls = await captureAll(async () => {
                        for (let i = 0; i < 2; i++) {
                            build(add({ debug: true, funLog: (...args) => logs.push(args) })).clearBroadcast()
                        }
                    })
                    assert.deepStrictEqual(logs, [[hintOf(side, key), { fn: `w-serv-broadcast ${side}`, reason, key }]], name) //契約: 讀取拋錯者reason為unreadable, 其餘為invalid; 同一鍵每行程一次
                    assert.deepStrictEqual(calls, { error: [], warn: [], log: [] }, name) //契約: 給予有效之funLog時不寫console
                }
            })

        }

        it('伺服端: undefined、null、布林與函數可通過', function() {
            for (let opt of [{}, { logDetail: undefined }, { logDetail: null }, { logDetail: true }, { logDetail: false }, { funLog: undefined }, { funLog: null }, { funLog: () => {} }]) {
                let srv = WServBroadcastServer(evem(), opt)
                srv.clearBroadcast()
            }
        })

        it('前端: undefined、null、布林與函數可通過', function() {
            for (let opt of [{}, { logDetail: undefined }, { logDetail: null }, { logDetail: true }, { logDetail: false }, { funLog: undefined }, { funLog: null }, { funLog: () => {} }]) {
                let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), opt)
                cli.clearBroadcast()
            }
        })

    })

})
