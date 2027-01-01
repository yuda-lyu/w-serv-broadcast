import assert from 'assert/strict'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { advance, flush, startPoll, captureConsole } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc, opt.maxClients):
//同時在線之前端數已達opt.maxClients(預設10000)時, 新的clientId以固定訊息[sys:polling] too many clients拒絕, 不建立任何狀態; 已在線者不受影響, 離線後名額即釋出;
//以驗證放行者計, 驗證中者不占名額, 故呼叫鉤子之前與放行之後各查一次; 滿額時不呼叫鉤子;
//被拒者不逐次通知, 由每秒一次之修剪彙總為error事件{ msg, err: { maxClients, rejected } }, rejected為上次通知後被拒之輪詢次數, 兩則至少相隔60次修剪
//
//在線逾時(固定10秒)與修剪週期(1秒)本身即規格, 全檔以假時鐘(mock.timers, 含Date)推進; 案內之await只排空微任務(flush), 不等真實時間


let FULL = '[sys:polling] too many clients'

//made, 本檔建立之伺服端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//gen, 建構伺服端並記錄事件; withHook為true時注入恆放行之鉤子(nHook為其被呼叫之次數); 未注入時之啟動提示交給預設之funLog, 不寫console
let gen = (opt = {}, withHook = false) => {
    let o = { nHook: 0, enters: [], leaves: [], errs: [] }
    let base = { funLog: () => {} }
    if (withHook) {
        base.verifyPolling = () => {
            o.nHook++
            return true
        }
    }
    o.srv = WServBroadcastServer(evem(), { ...base, ...opt })
    made.push(o.srv)
    o.srv.on('clientEnter', (clientId) => {
        o.enters.push(clientId)
    })
    o.srv.on('clientLeave', (clientId) => {
        o.leaves.push(clientId)
    })
    o.srv.on('error', (e) => {
        o.errs.push({ t: Date.now(), e })
    })
    return o
}

//poll, 輪詢一次並回傳其唯一之回覆
let poll = async (srv, clientId) => {
    let outs = startPoll(srv, { clientId })
    await flush()
    assert.equal(outs.length, 1, `${clientId}: 應恰有一次回覆`)
    return outs[0]
}

//online, 目前在線之clientId
let online = (srv) => srv.getClients().map((v) => v.key)


describe('server maxClients', function() {

    beforeEach(function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
    })

    afterEach(function() {
        made.forEach((srv) => {
            srv.clearBroadcast()
        })
        made.length = 0
        mock.timers.reset()
    })

    describe('名額', function() {

        for (let withHook of [false, true]) {
            let tag = withHook ? '有鉤子' : '無鉤子'

            it(`${tag}: maxClients為2時第3個前端被拒絕且不建立任何狀態, 已在線者照常輪詢並收到廣播`, async function() {
                let { srv, enters } = gen({ maxClients: 2 }, withHook)
                assert.deepEqual(await poll(srv, 'a'), { resolve: [] })
                assert.deepEqual(await poll(srv, 'b'), { resolve: [] })
                assert.deepEqual(await poll(srv, 'c'), { reject: FULL }) //契約: 已達上限者以固定訊息拒絕
                srv.broadcast('m1')
                assert.deepEqual(await poll(srv, 'c'), { reject: FULL }) //契約: 名額未釋出前一律拒絕
                assert.deepEqual(online(srv), ['a', 'b']) //契約: 被拒者不建立在線身分
                assert.deepEqual(Object.keys(srv.getMessages()), ['a', 'b']) //契約: 被拒者不建立佇列
                assert.deepEqual(await poll(srv, 'a'), { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //契約: 已在線者不受影響
                assert.deepEqual(await poll(srv, 'b'), { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //契約: 已在線者不受影響
                advance(10)
                assert.deepEqual(enters, ['a', 'b']) //契約: 被拒者不發clientEnter
            })

            it(`${tag}: 在線者離線後名額即釋出`, async function() {
                let { srv, leaves } = gen({ maxClients: 2 }, withHook)
                await poll(srv, 'a')
                await poll(srv, 'b')
                for (let i = 0; i < 5; i++) { //b持續輪詢至10秒, a不再輪詢
                    advance(2000)
                    await poll(srv, 'b')
                }
                assert.deepEqual(await poll(srv, 'c'), { reject: FULL }) //對照: 10000毫秒時a尚未逾時
                advance(60) //a於10050毫秒之偵測點離線, 1毫秒後送達
                assert.deepEqual(leaves, ['a'])
                assert.deepEqual(await poll(srv, 'c'), { resolve: [] }) //契約: 離線後名額即釋出
                assert.deepEqual(await poll(srv, 'd'), { reject: FULL }) //契約: 釋出者恰一個
                assert.deepEqual(online(srv), ['b', 'c'])
            })

        }

        it('滿額時不呼叫鉤子; 已在線者照常呼叫', async function() {
            let o = gen({ maxClients: 1 }, true)
            await poll(o.srv, 'a')
            assert.equal(o.nHook, 1)
            assert.deepEqual(await poll(o.srv, 'b'), { reject: FULL })
            assert.equal(o.nHook, 1) //契約: 滿額時於呼叫鉤子之前拒絕
            assert.deepEqual(await poll(o.srv, 'a'), { resolve: [] })
            assert.equal(o.nHook, 2) //契約: 已在線者不受影響
        })

        it('兩個驗證同時在途而只剩一個名額: 皆放行時先結算者建立狀態, 後結算者被拒絕', async function() {
            let gates = {}
            let verifyPolling = (input) => new Promise((resolve) => {
                gates[input.clientId] = resolve
            })
            let { srv, enters, errs } = gen({ maxClients: 1, verifyPolling })
            let outA = startPoll(srv, { clientId: 'a' })
            let outB = startPoll(srv, { clientId: 'b' })
            assert.deepEqual(Object.keys(gates), ['a', 'b']) //契約: 驗證中者不占名額, 兩者皆呼叫鉤子
            gates.b(true)
            await flush()
            gates.a(true)
            await flush()
            assert.deepEqual(outB, [{ resolve: [] }])
            assert.deepEqual(outA, [{ reject: FULL }]) //契約: 放行之後、建立狀態之前再查一次
            assert.deepEqual(online(srv), ['b'])
            advance(1001)
            assert.deepEqual(enters, ['b'])
            assert.deepEqual(errs.map((v) => v.e), [{ msg: FULL, err: { maxClients: 1, rejected: 1 } }]) //契約: 兩處之拒絕皆計入彙總
        })

        it('驗證期間他人已取得最後一個名額而鉤子拒絕: 仍以permission denied拒絕並發error, 不計入彙總', async function() {
            let rel = null
            let verifyPolling = (input) => {
                if (input.clientId === 'a') {
                    return true
                }
                return new Promise((resolve) => {
                    rel = resolve
                })
            }
            let { srv, errs } = gen({ maxClients: 1, verifyPolling })
            let outs = startPoll(srv, { clientId: 'b' })
            assert.deepEqual(await poll(srv, 'a'), { resolve: [] })
            rel(false)
            await flush()
            assert.deepEqual(outs, [{ reject: '[sys:polling] permission denied' }]) //契約: 驗證結果先於第二次之名額判斷
            advance(1001)
            assert.deepEqual(errs.map((v) => v.e), [{ msg: '[sys:polling] permission denied', err: false }]) //契約: 只有因滿額而拒絕者計入彙總
        })

        it('在線者之驗證跨過離線而名額已由他人取得: 放行後以滿額拒絕, 不超過上限', async function() {
            let rel = null
            let slow = false
            let verifyPolling = (input) => {
                if (!slow || input.clientId !== 'a') {
                    return true
                }
                return new Promise((resolve) => {
                    rel = resolve
                })
            }
            let { srv, leaves } = gen({ maxClients: 1, checkTimeoutMs: 60000, verifyPolling })
            await poll(srv, 'a')
            advance(5000)
            slow = true
            let outs = startPoll(srv, { clientId: 'a' }) //呼叫鉤子時a在線
            advance(5200)
            assert.deepEqual(leaves, ['a']) //前提: a已離線
            assert.deepEqual(await poll(srv, 'b'), { resolve: [] })
            rel(true)
            await flush()
            assert.deepEqual(outs, [{ reject: FULL }]) //契約: 放行之後再查一次, 以當下是否在線為準
            assert.deepEqual(online(srv), ['b'])
        })

        it('同一新前端之兩筆驗證同時在途而只剩一個名額: 皆放行者皆回覆', async function() {
            let rels = []
            let { srv, enters } = gen({ maxClients: 1, verifyPolling: () => new Promise((resolve) => rels.push(resolve)) })
            let out1 = startPoll(srv, { clientId: 'a' })
            let out2 = startPoll(srv, { clientId: 'a' })
            assert.equal(rels.length, 2) //前提: 兩筆皆在途
            rels.forEach((rel) => rel(true))
            await flush()
            assert.deepEqual([out1, out2], [[{ resolve: [] }], [{ resolve: [] }]]) //契約: 第二筆放行時該前端已在線, 不受名額影響
            advance(5)
            assert.deepEqual(enters, ['a'])
        })

        it('判斷順序: clientId與token長度不合者先於名額被拒絕, 不計入彙總; 兩者皆不合者先回clientId', async function() {
            let { srv, errs } = gen({ maxClients: 1 })
            await poll(srv, 'a')
            let out1 = startPoll(srv, { clientId: 'x'.repeat(129) })
            let out2 = startPoll(srv, { clientId: 'b', __sysToken__: 'x'.repeat(16385) })
            let out3 = startPoll(srv, { clientId: 'x'.repeat(129), __sysToken__: 'x'.repeat(16385) })
            assert.deepEqual([out1, out2, out3], [[{ reject: '[sys:polling] invalid clientId' }], [{ reject: '[sys:polling] invalid token' }], [{ reject: '[sys:polling] invalid clientId' }]]) //契約: 先到者先回
            advance(3000)
            assert.deepEqual(errs, []) //契約: 只有因滿額而拒絕者計入彙總
        })

    })

    describe('選項', function() {

        it('預設為10000: 第10000個前端放行, 第10001個拒絕', function() {
            let { srv } = gen()
            let nOk = 0
            for (let i = 1; i <= 10000; i++) {
                let outs = startPoll(srv, { clientId: `c${i}` })
                if (outs.length === 1 && Array.isArray(outs[0].resolve)) {
                    nOk++
                }
            }
            assert.equal(nOk, 10000) //契約: 預設10000
            assert.deepEqual(startPoll(srv, { clientId: 'c10001' }), [{ reject: FULL }]) //契約: 預設10000
            assert.deepEqual(startPoll(srv, { clientId: 'c10000' }), [{ resolve: [] }]) //契約: 已在線者不受影響
        })

        it('大於預設之值照用', function() {
            let { srv } = gen({ maxClients: 10001 })
            let nOk = 0
            for (let i = 0; i < 10002; i++) {
                if (startPoll(srv, { clientId: `c${i}` })[0].resolve) {
                    nOk++
                }
            }
            assert.equal(nOk, 10001) //契約: 1至2147483647皆有效, 不夾至預設
        })

        it('有效值(1、數字字串)照用', function() {
            for (let [maxClients, n] of [[1, 1], ['3', 3]]) {
                let { srv } = gen({ maxClients })
                let outs = []
                for (let i = 0; i <= n; i++) {
                    outs.push(...startPoll(srv, { clientId: `c${i}` }))
                }
                assert.deepEqual(outs, [...Array(n).fill({ resolve: [] }), { reject: FULL }], `maxClients=${JSON.stringify(maxClients)}`) //契約: 1至2147483647之整數或其數字字串
            }
        })

        it('無效值取預設, opt.debug為true時提示; 上限值2147483647為有效', function() {
            let msg = '[w-serv-broadcast WServBroadcastServer] invalid opt.maxClients: must be an integer from 1 to 2147483647, using default 10000'
            let run = (maxClients) => {
                getOptReader.resetWarned()
                let logs = []
                let { srv } = gen({ maxClients, debug: true, funLog: (label) => logs.push(label) })
                for (let i = 0; i < 17; i++) { //多於'0x10'誤判為16時之名額
                    startPoll(srv, { clientId: `c${i}` })
                }
                return { hints: logs.filter((v) => v.includes('maxClients')), n: online(srv).length }
            }
            for (let v of [0, -1, 1.5, 2147483648, 'x', '0x10', '', true, Infinity, {}]) {
                assert.deepEqual(run(v), { hints: [msg], n: 17 }, `maxClients=${String(v)}`) //契約: 無效取預設10000, debug時提示一次
            }
            assert.deepEqual(run(2147483647), { hints: [], n: 17 }) //契約: 有效範圍含上限
        })

    })

    describe('彙總通知', function() {

        it('首次修剪之前不通知, 修剪時彙總為一則, 內容為上限與被拒之次數; 其後無被拒者不再通知', async function() {
            let { srv, errs } = gen({ maxClients: 1 })
            await poll(srv, 'a')
            for (let i = 0; i < 5; i++) {
                await poll(srv, `x${i}`)
            }
            advance(999)
            assert.deepEqual(errs, []) //契約: 不逐次發事件
            advance(2) //1000毫秒修剪, 1毫秒後送達
            assert.deepEqual(errs, [{ t: 1001, e: { msg: FULL, err: { maxClients: 1, rejected: 5 } } }]) //契約: 由修剪計時器彙總
            advance(70000)
            assert.equal(errs.length, 1) //契約: 無被拒者不發
            await poll(srv, 'b') //a已離線, 名額已釋出
            await poll(srv, 'x9')
            advance(1001)
            assert.equal(errs.length, 2) //契約: 已隔60次修剪以上者, 於下一次修剪即通知
            assert.deepEqual(errs[1].e, { msg: FULL, err: { maxClients: 1, rejected: 1 } }) //契約: rejected為上次通知後之次數
        })

        it('持續被拒130秒共3則, 兩則相隔60次修剪, 計數不遺漏', async function() {
            let { srv, errs } = gen({ maxClients: 1 })
            await poll(srv, 'a')
            let nRejected = 0
            for (let i = 0; i < 260; i++) { //每500毫秒被拒一次
                advance(500)
                await poll(srv, 'a')
                assert.deepEqual(await poll(srv, 'x'), { reject: FULL })
                nRejected++
            }
            assert.equal(Date.now(), 130000)
            assert.deepEqual(errs.map((v) => v.t), [1001, 61001, 121001]) //契約: 首次於第1次修剪, 其後至少隔60次修剪
            for (let i = 0; i < 60; i++) { //不再有被拒者, a保持在線
                advance(1000)
                await poll(srv, 'a')
            }
            assert.deepEqual(errs.map((v) => v.t), [1001, 61001, 121001, 181001]) //契約: 餘數於下一次可通知時送出
            assert.equal(errs.reduce((s, v) => s + v.e.err.rejected, 0), nRejected) //契約: 計數不遺漏、不重複
        })

        it('停止後不發: 停止前尚未彙總者不通知; 彙總於prune之觀察回調之後, 故於該回調內停止者連排定亦無', async function() {
            let { srv, errs } = gen({ maxClients: 1 })
            await poll(srv, 'a')
            assert.deepEqual(await poll(srv, 'x'), { reject: FULL }) //前提: 有待彙總者
            srv.clearBroadcast()
            advance(3000)
            assert.deepEqual(errs, []) //契約: 停止後不再派發本套件之事件

            for (let stop of [false, true]) {
                let seq = []
                let o = null
                o = gen({
                    maxClients: 1,
                    onTrace: (e) => {
                        if (e.type === 'prune' || (e.type === 'emit' && e.name === 'error')) {
                            seq.push(e.type)
                        }
                        if (stop && e.type === 'prune') {
                            o.srv.clearBroadcast()
                        }
                    },
                })
                await poll(o.srv, 'a')
                assert.deepEqual(await poll(o.srv, 'x'), { reject: FULL }) //前提: 有待彙總者
                advance(1500)
                assert.deepEqual(seq, stop ? ['prune'] : ['prune', 'emit']) //契約: 先通知prune才彙總; 回調內停止者, 其後本應接續之動作不執行
                assert.equal(o.errs.length, stop ? 0 : 1)
            }
        })

        it('無error監聽者時走診斷輸出: 只含標籤與安全摘要, 仍只一則', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { maxClients: 1, verifyPolling: () => true, onTrace: tr.onTrace })
            made.push(srv)
            let calls = await captureConsole(async () => {
                await poll(srv, 'a')
                await poll(srv, 'x')
                await poll(srv, 'x')
                advance(1001)
            })
            assert.deepEqual(calls, [[`[w-serv-broadcast] ${FULL}`, { src: 'error', errType: 'object' }]]) //契約: 無error監聽者時改以診斷輸出, 預設不含值
            assert.equal(tr.count({ type: 'report', src: 'error', msg: FULL, via: 'console' }), 1)
        })

    })

})
