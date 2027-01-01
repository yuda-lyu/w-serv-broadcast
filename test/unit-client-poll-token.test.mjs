import assert from 'assert/strict'
import vm from 'node:vm'
import { inspect } from 'node:util'
import { mock } from 'node:test'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import cvToken from '../src/cvToken.mjs'
import genPollToken from '../src/genPollToken.mjs'
import { genConnector, recordClient, advance, flush, genRevoked } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import { genDefer, tokenKinds } from './tools/tokenKinds.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastClient之JSDoc, opt.getToken; 規則帳本R19〈前端送出之token與等候〉):
//  送出者恆為字串: 字串原樣, 有限數字轉為其文字, 其餘取空字串; 給了而不可用之值於opt.debug為true時提示一次(不含值), undefined與null不提示
//  回傳Promise或其他具then函數之物件者等其結果; 每輪回傳同一個尚未完成之Promise者, 只於其上等候一次, 其後各輪接手其結果


let KEY = '__sysToken__'

//made, 本檔建立之前端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//gen, 建構前端並記錄各輪之輸入
let gen = (opt) => {
    let inputs = []
    let tr = genTracer()
    let conn = genConnector((n, func, input) => {
        inputs.push(input)
        return Promise.resolve([])
    })
    conn.clientId = 'cid-1'
    let cli = WServBroadcastClient(conn, { timePolling: 20, onTrace: tr.onTrace, ...opt })
    made.push(cli)
    return { cli, inputs, tr, rec: recordClient(cli) }
}

//drain, 排空微任務與其接續者
let drain = async (n) => {
    for (let i = 0; i < n; i++) {
        await flush()
    }
}


describe('client poll token', function() {

    afterEach(function() {
        made.forEach((cli) => {
            cli.clearBroadcast()
        })
        made.length = 0
    })

    describe('cvToken', function() {

        it('字串原樣, 有限數字轉為文字, 其餘為空字串', function() {
            for (let { name, value, token } of tokenKinds()) {
                assert.equal(cvToken(value), token, name)
            }
            assert.equal(cvToken(-0), '0') //同經JSON傳輸後之值
        })

    })

    describe('genPollToken', function() {

        it('不是Promise者同步交還轉換後之值, 每次呼叫getToken一次, 拋錯原樣向上', function() {
            let n = 0
            let f = genPollToken(() => ++n, (v) => `<${v}>`)
            assert.deepEqual([f(), f(), n], ['<1>', '<2>', 2])
            let err = new Error('boom')
            let f2 = genPollToken(() => {
                throw err
            }, String)
            assert.throws(f2, (e) => e === err)
        })

        it('同一個尚未完成之Promise: 1,000輪只等候1次, 完成後以最後一輪交出', async function() {
            let d = genDefer()
            let f = genPollToken(() => d.pm, (v) => `<${v}>`)
            let settled = []
            for (let i = 0; i < 1000; i++) {
                f().then((v) => {
                    settled.push([i, v])
                })
            }
            await drain(3)
            assert.equal(d.n, 1)
            assert.deepEqual(settled, [])
            d.resolve('tok')
            await drain(3)
            assert.equal(d.n, 1)
            assert.deepEqual(settled, [[999, '<tok>']]) //先前各輪皆已逾時, 其結果無人使用
        })

        it('同一個已完成之Promise: 每輪照常取得', async function() {
            let d = genDefer()
            let f = genPollToken(() => d.pm, cvToken)
            d.resolve('tok')
            for (let i = 1; i <= 3; i++) {
                assert.equal(await f(), 'tok')
                assert.equal(d.n, i)
            }
        })

        it('尚未完成時換成另一個Promise: 等候新者, 舊者其後完成不影響新者', async function() {
            let a = genDefer()
            let b = genDefer()
            let now = a
            let f = genPollToken(() => now.pm, cvToken)
            let got = []
            f().then((v) => got.push(['a', v]))
            now = b
            f().then((v) => got.push(['b1', v]))
            await drain(3)
            assert.deepEqual([a.n, b.n], [1, 1])
            a.resolve('tokA')
            await drain(3)
            assert.deepEqual(got, [['a', 'tokA']])
            f().then((v) => got.push(['b2', v])) //舊者完成後, 新者仍視為等候中
            await drain(3)
            assert.equal(b.n, 1)
            b.resolve('tokB')
            await drain(3)
            assert.deepEqual(got, [['a', 'tokA'], ['b2', 'tokB']])
        })

        it('同一個尚未完成之Promise其後被拒絕: 最後一輪以原錯誤拒絕, 沒有未處理之拒絕; 再取得者照常等候', async function() {
            let un = []
            let onUn = (r) => {
                un.push(r)
            }
            process.on('unhandledRejection', onUn)
            try {
                let d = genDefer()
                let f = genPollToken(() => d.pm, cvToken)
                let got = []
                for (let i = 0; i < 3; i++) {
                    f().then(() => got.push([i, null]), (e) => got.push([i, e]))
                }
                let err = new Error('boom')
                d.reject(err)
                await drain(3)
                assert.equal(d.n, 1)
                assert.equal(got.length, 1)
                assert.equal(got[0][0], 2)
                assert.ok(got[0][1] === err)
                await assert.rejects(f, (e) => e === err)
                assert.equal(d.n, 2)
                await drain(3)
                assert.deepEqual(un, [])
            }
            finally {
                process.off('unhandledRejection', onUn)
            }
        })

        it('具then函數而非Promise之物件、跨執行環境之Promise: 等其結果, then恰被呼叫一次', async function() {
            let n = 0
            let th = {
                then(resolve) {
                    n++
                    resolve('tok')
                },
            }
            assert.equal(await genPollToken(() => th, cvToken)(), 'tok')
            assert.equal(n, 1)
            let err = new Error('boom')
            let bad = {
                then() {
                    throw err
                },
            }
            await assert.rejects(genPollToken(() => bad, cvToken)(), (e) => e === err)
            assert.equal(await genPollToken(vm.runInNewContext('() => Promise.resolve(7)'), cvToken)(), '7')
        })

        it('then不是函數、讀取then即拋錯者(含已撤銷之Proxy): 不等候, 同步視為沒有token', function() {
            let thrower = Object.defineProperty({}, 'then', {
                get() {
                    throw new Error('no read')
                },
            })
            for (let v of [{ then: 1 }, thrower, genRevoked()]) {
                assert.equal(genPollToken(() => v, cvToken)(), '')
            }
        })

    })

    describe('前端元件', function() {

        it('等候登入(每輪回傳同一個尚未完成之Promise)期間只等候1次且不發出輪詢, 完成後以其值輪詢', async function() {
            mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
            try {
                let step = async (ms) => {
                    for (let i = 0; i < ms; i += 50) {
                        advance(50)
                        await drain(3)
                    }
                }
                let d = genDefer()
                let nCall = 0
                let { inputs, rec } = gen({
                    getToken: () => {
                        nCall++
                        return d.pm
                    },
                    tokenTimeoutMs: 100,
                    timePolling: 200,
                })
                await step(20000)
                assert.ok(nCall >= 50, `nCall[${nCall}]`) //前提: 已取得多輪
                assert.equal(rec.count('error'), nCall - 1) //契約: 逾時即該輪失敗並通知(最後一輪尚在時限內)
                assert.deepEqual(inputs, [])
                assert.equal(d.n, 1)
                d.resolve(94821)
                await step(400)
                assert.ok(inputs.length >= 1)
                assert.deepEqual(inputs[0], { clientId: 'cid-1', mark: '', [KEY]: '94821' })
                assert.equal(rec.count('openOnce'), 1)
            }
            finally {
                made.forEach((cli) => {
                    cli.clearBroadcast()
                })
                mock.timers.reset()
            }
        })

        //提示每行程只一次, 故本案須先於下方各種值之案, 且先驗不應提示者
        it('opt.debug為true時, 不可用之值提示一次且不含該值; 可用之值、undefined與null不提示, 未開者不提示', async function() {
            let runDebug = async (debug, value) => {
                let msgs = []
                let { cli, tr } = gen({ getToken: () => value, debug, funLog: (...args) => msgs.push(args) })
                await tr.wait({ type: 'result', n: 2 })
                cli.clearBroadcast()
                return msgs
            }
            for (let { name, value } of tokenKinds().filter((v) => !v.isWarn)) {
                assert.deepEqual(await runDebug(true, value), [], name)
            }
            let value = { a: 'SECRET' }
            assert.deepEqual(await runDebug(false, value), [])
            assert.deepEqual(await runDebug(true, value), [[
                '[w-serv-broadcast WServBroadcastClient] invalid opt.getToken: must be a function that returns or resolves to a string or a finite number, using default an empty token',
                { fn: 'w-serv-broadcast WServBroadcastClient', reason: 'invalid', key: 'getToken' },
            ]])
        })

        for (let isAsync of [false, true]) {
            it(`${isAsync ? '以Promise回傳' : '直接回傳'}之各種值: 送出之token`, async function() {
                for (let { name, value, token } of tokenKinds()) {
                    let { cli, inputs, tr } = gen({
                        getToken: () => (isAsync ? Promise.resolve(value) : value),
                    })
                    await tr.wait({ type: 'result', n: 2 })
                    cli.clearBroadcast()
                    assert.deepEqual(inputs.slice(0, 2).map((v) => v[KEY]), [token, token], name)
                    assert.ok(inputs.every((v) => Object.hasOwn(v, KEY)), name) //契約: 固定鍵恆存在
                }
            })
        }

        it('具then函數而非Promise之物件: 以其結果送出', async function() {
            let { inputs, tr } = gen({
                getToken: () => ({
                    then(resolve) {
                        resolve('tok-th')
                    },
                }),
            })
            await tr.wait({ type: 'result' })
            assert.equal(inputs[0][KEY], 'tok-th')
        })

        it('數字之token亦列入診斷輸出之遮罩', async function() {
            let n = 0
            let outs = []
            let { tr } = gen({
                getToken: () => {
                    n++
                    if (n === 1) {
                        return 948215573
                    }
                    throw new Error('denied for 948215573')
                },
                funLog: (label, safe, detail) => outs.push(detail),
            })
            made[0].removeAllListeners('error') //沒有error監聽者, 該則改以診斷輸出輸出
            await tr.wait({ type: 'report', src: 'error' })
            assert.equal(outs.length, 1)
            let text = inspect(outs[0], { depth: 5 })
            assert.ok(text.includes('denied for ***'), text)
            assert.ok(!text.includes('948215573'), text)
        })

    })

})
