import assert from 'assert/strict'
import { inspect } from 'node:util'
import { mock } from 'node:test'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { genConnector, recordClient, advance, flush, trackTimers } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastClient之JSDoc, opt.tokenTimeoutMs):
//T1 每輪取得token之時限, 預設10000毫秒, 須為1至2147483647之整數(數字字串亦可), 無效值取預設;
//T2 逾時即該輪失敗: 不發出輪詢, 以{ msg: '[sys:polling] error', err }通知並轉為未連線, err為固定訊息getToken timeout之Error; 下一輪重新呼叫getToken;
//T3 逾時後才得到之token不送出, 惟仍列入診斷輸出之遮罩; 逾時後才reject者捨棄, 不成為未處理之rejection;
//T4 時限內完成者計時器隨即清除; 停止時不等時限, 計時器隨即清除, 其後不發出輪詢、不派發事件


let KEY = '__sysToken__'

//made, 本檔建立之前端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//deferred
let deferred = () => {
    let o = {}
    o.promise = new Promise((resolve, reject) => {
        o.resolve = resolve
        o.reject = reject
    })
    return o
}

//gen, 建構前端; getToken每次呼叫皆回傳一個由測試控制之Promise, 記於calls
let gen = (opt = {}) => {
    let calls = []
    let inputs = []
    let tr = genTracer()
    let conn = genConnector((n, func, input) => {
        inputs.push(input)
        return Promise.resolve([])
    })
    conn.clientId = 'cid-1'
    let getToken = () => {
        let d = deferred()
        calls.push(d)
        return d.promise
    }
    let cli = WServBroadcastClient(conn, { getToken, onTrace: tr.onTrace, ...opt })
    made.push(cli)
    return { cli, calls, inputs, tr, rec: recordClient(cli) }
}

//step, 以假時鐘逐毫秒推進ms毫秒, 每毫秒後排空微任務
let step = async (ms) => {
    for (let i = 0; i < ms; i++) {
        advance(1)
        await flush()
    }
}

//isTimeoutErr, 是否為取得token逾時之error事件內容
let isTimeoutErr = (e) => {
    return e.msg === '[sys:polling] error' && e.err instanceof Error && e.err.message === 'getToken timeout'
}


describe('client getToken timeout', function() {

    beforeEach(function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
    })

    afterEach(function() {
        made.forEach((cli) => {
            cli.clearBroadcast()
        })
        made.length = 0
        mock.timers.reset()
    })

    it('逾時即該輪失敗: 滿時限才判定, 不發出輪詢, 以固定訊息通知; 下一輪重新呼叫getToken, 取得後即恢復', async function() {
        let { calls, inputs, tr, rec } = gen({ timePolling: 300, tokenTimeoutMs: 200 })
        await step(1) //首輪
        assert.equal(calls.length, 1, '前置: 首輪應已呼叫getToken')
        await step(199)
        assert.equal(tr.count({ type: 'result' }), 0) //契約T2: 未滿時限不判定
        await step(2)
        assert.deepEqual(tr.of({ type: 'result' }).map((e) => [e.n, e.ok, e.reason]), [[1, false, 'error']]) //契約T2: 該輪失敗
        await step(2)
        assert.equal(rec.list.length, 1, inspect(rec.list)) //契約T2: 每輪失敗恰一則error
        assert.ok(isTimeoutErr(rec.of('error')[0]), inspect(rec.list)) //契約T2: err為固定訊息之Error
        assert.deepEqual(Object.keys(rec.of('error')[0]), ['msg', 'err']) //契約T2: 內容恆為{ msg, err }
        assert.deepEqual(inputs, []) //契約T2: 不發出輪詢

        //第2輪: 前一次之getToken仍未結算亦重新呼叫
        await step(100)
        assert.equal(calls.length, 2) //契約T2: 下一輪重新呼叫
        calls[1].resolve('tok-2')
        await step(3)
        assert.deepEqual(inputs, [{ clientId: 'cid-1', mark: '', [KEY]: 'tok-2' }]) //契約T2: 取得後即發出
        assert.deepEqual(rec.seq(), ['error', 'openOnce', 'open'])
    })

    it('連線後逾時轉為未連線, 恢復時再發open', async function() {
        let { calls, rec } = gen({ timePolling: 100, tokenTimeoutMs: 50 })
        await step(1)
        calls[0].resolve('tok-1')
        await step(3)
        assert.deepEqual(rec.seq(), ['openOnce', 'open'], '前置: 應已連線')
        await step(155) //第2輪於100毫秒開始, 於150毫秒逾時
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'error']) //契約T2
        await step(45) //第3輪於200毫秒開始
        calls[2].resolve('tok-3')
        await step(3)
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'error', 'open']) //契約T2: 轉為未連線, 故恢復時再發open
    })

    it('未給或無效者時限為10000毫秒; 有效之數字字串採用之', async function() {
        let bads = [undefined, null, 0, -1, 1.5, '0x10', '', 'abc', NaN, Infinity, 2147483648, true, {}, []]
        let cs = bads.map((v) => gen({ timePolling: 60000, tokenTimeoutMs: v }))
        let c50 = gen({ timePolling: 60000, tokenTimeoutMs: '50' })
        let cMax = gen({ timePolling: 60000, tokenTimeoutMs: 2147483647 })
        await step(1 + 49)
        assert.equal(c50.tr.count({ type: 'result' }), 0)
        await step(2)
        assert.equal(c50.tr.count({ type: 'result', reason: 'error' }), 1) //契約T1: 數字字串亦可
        await step(10000 - 52)
        assert.deepEqual(cs.map((c) => c.tr.count({ type: 'result' })), bads.map(() => 0)) //契約T1: 未滿10000毫秒
        await step(4)
        assert.deepEqual(cs.map((c) => c.rec.of('error').filter(isTimeoutErr).length), bads.map(() => 1)) //契約T1: 滿10000毫秒即逾時
        assert.equal(cMax.tr.count({ type: 'result' }), 0) //契約T1: 計時器上限為有效值, 不逾時
    })

    it('逾時後才得到之token不送出, 逾時後才reject者不成為未處理之rejection', async function() {
        let unhandled = []
        let onUnhandled = (r) => {
            unhandled.push(r)
        }
        process.on('unhandledRejection', onUnhandled)
        try {
            for (let mode of ['resolve', 'reject']) {
                let { cli, calls, inputs, rec } = gen({ timePolling: 100, tokenTimeoutMs: 20 })
                await step(25)
                assert.equal(rec.of('error').filter(isTimeoutErr).length, 1, `${mode}: 前置: 首輪應已逾時`)
                if (mode === 'resolve') {
                    calls[0].resolve('tok-late')
                }
                else {
                    calls[0].reject(new Error('late boom'))
                }
                await step(5)
                assert.deepEqual(inputs, [], mode) //契約T3: 逾時後之token不送出
                assert.equal(rec.list.length, 1, mode) //契約T3: 不另通知
                await step(75) //第2輪
                calls[1].resolve('tok-2')
                await step(2)
                assert.deepEqual(inputs.map((v) => v[KEY]), ['tok-2'], mode) //契約T2、T3: 其後之輪只帶該輪取得之token
                cli.clearBroadcast()
            }
            await flush()
        }
        finally {
            process.off('unhandledRejection', onUnhandled)
        }
        assert.deepEqual(unhandled, []) //契約T3
    })

    it('逾時後才得到之token仍列入遮罩: 其後之錯誤含該字串時, 診斷細節不含之', async function() {
        let logs = []
        let { cli, calls } = gen({ timePolling: 100, tokenTimeoutMs: 20, funLog: (label, safe, detail) => logs.push({ label, safe, detail }) })
        cli.removeAllListeners('error') //無error監聽者時改以診斷輸出
        await step(25)
        calls[0].resolve('tok-late-Zq83')
        await step(76) //第2輪: 使用端之錯誤引用先前取得之token
        calls[1].reject(new Error('refresh failed for tok-late-Zq83'))
        await step(3)
        assert.equal(logs.length, 2, inspect(logs))
        let s = inspect(logs, { depth: 6 })
        assert.ok(s.includes('refresh failed for ***'), s) //契約T3: 遮罩為***
        assert.ok(!s.includes('tok-late-Zq83'), s) //契約T3
    })

    it('逾時錯誤之內容不含使用端之值', async function() {
        let { calls, rec } = gen({ timePolling: 100, tokenTimeoutMs: 20 })
        await step(25)
        let { err } = rec.of('error')[0]
        assert.equal(err.message, 'getToken timeout') //契約T2: 固定訊息
        assert.deepEqual(Object.keys(err), []) //契約T2: 不另帶資料
        assert.equal(calls.length, 1)
    })

})


describe('client getToken timeout (timers)', function() {

    afterEach(function() {
        made.forEach((cli) => {
            cli.clearBroadcast()
        })
        made.length = 0
    })

    it('時限內完成者, 時限之計時器隨即清除', async function() {
        let tt = trackTimers()
        try {
            let { calls, tr } = gen({ timePolling: 60000, tokenTimeoutMs: 50000 })
            await tr.wait({ type: 'tick' })
            assert.equal(tt.live(), 2, '前置: 取得token期間應有輪詢與時限之計時器')
            calls[0].resolve('tok-1')
            await tr.wait({ type: 'deliver', name: 'open' })
            assert.equal(tt.live(), 1) //契約T4: 只剩輪詢之計時器
        }
        finally {
            tt.restore()
        }
    })

    it('取得token期間停止: 時限之計時器隨即清除(不等getToken與時限), 其後不發出輪詢、不派發事件', async function() {
        for (let late of ['never', 'resolve', 'reject']) {
            let tt = trackTimers()
            try {
                let { cli, calls, inputs, tr, rec } = gen({ timePolling: 60000, tokenTimeoutMs: 50000 })
                await tr.wait({ type: 'tick' })
                assert.equal(tt.live(), 2, `${late}: 前置: 取得token期間應有輪詢與時限之計時器`)
                cli.clearBroadcast()
                await flush()
                assert.equal(tt.live(), 0, late) //契約T4: 計時器隨即清除, 行程可立即結束
                if (late === 'resolve') {
                    calls[0].resolve('tok-late')
                }
                else if (late === 'reject') {
                    calls[0].reject(new Error('late boom'))
                }
                await flush()
                await flush()
                assert.deepEqual(inputs, [], late) //契約T4
                assert.deepEqual(rec.list, [], late) //契約T4
                assert.equal(tt.live(), 0, late) //契約T4: 其後亦無已排定之派發
            }
            finally {
                tt.restore()
            }
        }
    })

    it('於getToken內停止者, 時限之計時器亦隨即清除, 不發出輪詢', async function() {
        let tt = trackTimers()
        try {
            let r = null
            let getToken = () => {
                r.cli.clearBroadcast()
                return new Promise(() => {}) //永不結算
            }
            r = gen({ timePolling: 60000, tokenTimeoutMs: 50000, getToken })
            await r.tr.wait({ type: 'stop' })
            await flush()
            assert.equal(tt.live(), 0) //契約T4
            assert.deepEqual(r.inputs, []) //契約T4
            assert.deepEqual(r.rec.list, []) //契約T4
        }
        finally {
            tt.restore()
        }
    })

})
