import assert from 'assert'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { genConnector, recordClient } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約(WServBroadcastClient之JSDoc, opt.onTrace與clearBroadcast; 規則帳本R16):
//opt.onTrace之回調於內部事件發生當下同步呼叫, 使用端可能在回調內呼叫clearBroadcast; 停止後不再發出輪詢(不呼叫getToken、不呼叫通訊物件之execute)、
//不再通知(除停止當下已在進行之那次派發之deliver與report外), 停止前已排定而於停止後被閘門丟棄之事件不通知
//不變式: 停止於tick或request回調內者, 該輪不發出請求, 且不留下使本輪「進行中」之狀態(execIng); 停止後無下一輪, 故該狀態不可觀察, 由此處之事件序列與呼叫次數間接釘住


//nextMacro, 讓出至其後之計時器階段: 先於本呼叫排定之setTimeout(…, 0)皆已觸發(同延遲之計時器依排定順序觸發, 非以經過時間同步)
let nextMacro = () => new Promise((resolve) => setTimeout(resolve, 0))

//settle, 讓出已排入之微任務(setImmediate於微任務清空後才觸發)與其後之兩個計時器階段; 用於否定斷言之觀察窗
//  停止後本應不發生之後續動作(同步接在回調之後、或經微任務鏈、或1ms脫勾之派發計時器)皆排定在先, 必先於此窗結束
let settle = async () => {
    await new Promise((resolve) => setImmediate(resolve))
    await nextMacro()
    await nextMacro()
}

//types
let types = (tr) => tr.events.map((e) => e.type)

//made, 本檔建立之前端實體; 於afterEach一律停止(停止可重複呼叫), 使斷言失敗時不殘留計時器而讓mocha自行結束
let made = []

//gen, 建構前端; stopOn(e)為真之onTrace事件於回調內呼叫clearBroadcast(回調內才取得cli, 故只能用於start之後之事件)
//  withToken為真時給getToken(asyncToken為真者為async函數, 否則sync; 回傳固定字串), 記錄呼叫次數nToken; fnRound(n)為各輪execute之回傳, 預設resolve空陣列
let gen = ({ stopOn, withToken = false, asyncToken = false, fnRound = null, timePolling = 60000, extra = {} }) => {
    let tr = genTracer({ msCap: 5000 })
    let ref = { cli: null }
    let o = { nToken: 0 }
    let conn = genConnector((n) => {
        return fnRound ? fnRound(n) : Promise.resolve([])
    })
    let opt = {
        ...extra,
        timePolling,
        onTrace: (e) => {
            tr.onTrace(e)
            if (stopOn(e)) {
                ref.cli.clearBroadcast()
            }
        },
    }
    if (withToken) {
        opt.getToken = () => {
            o.nToken++
            return 'tok'
        }
        if (asyncToken) {
            opt.getToken = async () => {
                o.nToken++
                return 'tok'
            }
        }
    }
    let cli = WServBroadcastClient(conn, opt)
    ref.cli = cli
    made.push(cli)
    let rec = recordClient(cli)
    return { cli, conn, tr, rec, o }
}


describe('client stop inside onTrace callback', function() {

    afterEach(function() {
        made.forEach((cli) => {
            cli.clearBroadcast()
        })
        made.length = 0
    })

    //variants, 輪詢輸入之token來源: 未給getToken、sync之getToken、async之getToken(回傳Promise, 發出前須等其resolve)
    let variants = [
        { label: '未給getToken', withToken: false, asyncToken: false },
        { label: '給了getToken(sync)', withToken: true, asyncToken: false },
        { label: '給了getToken(async)', withToken: true, asyncToken: true },
    ]

    describe('tick回調內停止: 該輪不發出輪詢', function() {

        for (let { label, withToken, asyncToken } of variants) {

            it(`${label}, 首輪(建構後立即之輪)之tick回調內停止: 不呼叫getToken、不呼叫execute、不通知request與result、不派發事件`, async function() {
                let { conn, tr, rec, o } = gen({ stopOn: (e) => e.type === 'tick', withToken, asyncToken })
                await tr.wait({ type: 'stop' })
                await settle()
                assert.deepStrictEqual(types(tr), ['start', 'tick', 'stop']) //契約: 停止後不再通知request、result; 停止通知之後無任何通知
                assert.strictEqual(conn.nExec, 0) //契約: 停止後不再發出輪詢
                assert.strictEqual(o.nToken, 0) //契約: 停止後不再呼叫getToken
                assert.deepStrictEqual(rec.list, []) //契約: 停止後不派發本套件之事件
                assert.strictEqual(tr.of({ type: 'stop' })[0].inflight, true) //契約: stop之inflight為停止時是否有進行中之輪詢(本輪已開始而尚未結算, 含尚未發出請求者)
            })

            it(`${label}, 第2輪之tick回調內停止: 第1輪照常, 第2輪不發出(getToken與execute皆只有第1輪之1次)`, async function() {
                let { conn, tr, rec, o } = gen({ stopOn: (e) => e.type === 'tick' && e.n === 2 && e.skipped === false, withToken, asyncToken, timePolling: 20 })
                await tr.wait({ type: 'stop' })
                await settle()
                assert.strictEqual(tr.count({ type: 'tick', skipped: false }), 2) //前提: 第2輪已開始
                assert.strictEqual(tr.count({ type: 'request' }), 1) //契約: 第2輪不通知request
                assert.strictEqual(tr.count({ type: 'result' }), 1) //契約: 第2輪不通知result
                assert.strictEqual(conn.nExec, 1) //契約: 第2輪不發出輪詢
                assert.strictEqual(o.nToken, withToken ? 1 : 0) //契約: 第2輪不呼叫getToken
                assert.strictEqual(tr.events[tr.events.length - 1].type, 'stop') //契約: 停止通知為最後一個通知(第1輪之派發事件於停止後被閘門丟棄而不通知)
                assert.strictEqual(rec.count('error'), 0) //前提: 第1輪無失敗
            })
        }

    })

    describe('request回調內停止: 該輪不呼叫通訊物件之execute', function() {

        for (let { label, withToken, asyncToken } of variants) {

            it(`${label}, 首輪之request回調內停止: 不呼叫execute、不通知result、不派發事件`, async function() {
                let { conn, tr, rec, o } = gen({ stopOn: (e) => e.type === 'request', withToken, asyncToken })
                await tr.wait({ type: 'stop' })
                await settle()
                assert.deepStrictEqual(types(tr), ['start', 'tick', 'request', 'stop']) //契約: 停止後不再通知
                assert.strictEqual(conn.nExec, 0) //契約: 停止後不發出本輪之輪詢
                assert.strictEqual(o.nToken, withToken ? 1 : 0) //契約: token於發出前取得(request通知對應已取得token之輸入), 停止後不再取得
                assert.deepStrictEqual(rec.list, []) //契約: 停止後不派發本套件之事件
                assert.strictEqual(tr.of({ type: 'stop' })[0].inflight, true) //契約: stop之inflight為停止時是否有進行中之輪詢
            })

            it(`${label}, 第2輪之request回調內停止: 第1輪照常, 第2輪不呼叫execute`, async function() {
                let { conn, tr, o } = gen({ stopOn: (e) => e.type === 'request' && e.n === 2, withToken, asyncToken, timePolling: 20 })
                await tr.wait({ type: 'stop' })
                await settle()
                assert.strictEqual(tr.count({ type: 'request' }), 2) //前提: 第2輪已通知request(停止之回調即其通知)
                assert.strictEqual(tr.count({ type: 'result' }), 1) //契約: 第2輪不通知result
                assert.strictEqual(conn.nExec, 1) //契約: 第2輪不呼叫execute
                assert.strictEqual(o.nToken, withToken ? 2 : 0) //契約: 第2輪之token已於request通知前取得
                assert.strictEqual(tr.events[tr.events.length - 1].type, 'stop') //契約: 停止通知為最後一個通知
            })
        }

    })

    describe('result回調內停止: 該輪結果不派發事件(停止閘門於排定時判斷)', function() {

        let throwSync = () => {
            throw new Error('sync')
        }
        let cases = [
            { name: '合格回應(含broadcast訊息)', fnRound: () => Promise.resolve([{ mode: 'broadcast', data: 'x' }]), ok: true },
            { name: '不合協定之回應', fnRound: () => Promise.resolve({ not: 'array' }), ok: false },
            { name: 'execute之reject', fnRound: () => Promise.reject(new Error('boom')), ok: false },
            { name: 'execute同步拋錯(經tick之catch收尾)', fnRound: throwSync, ok: false },
        ]
        for (let c of cases) {
            it(`${c.name}: 不派發openOnce、open、broadcast、error, 不通知emit`, async function() {
                let { tr, rec } = gen({ stopOn: (e) => e.type === 'result', fnRound: c.fnRound })
                await tr.wait({ type: 'stop' })
                await settle()
                assert.deepStrictEqual(types(tr), ['start', 'tick', 'request', 'result', 'stop']) //契約: 停止後不再通知(含emit、deliver)
                assert.strictEqual(tr.of({ type: 'result' })[0].ok, c.ok) //前提: 結果種類
                assert.deepStrictEqual(rec.list, []) //契約: 停止後不派發本套件之事件
            })
        }

    })

    describe('通訊物件之execute內停止: 該輪不通知result、不派發事件', function() {

        //finals, execute於停止之後之各種結束方式(前二者於計時器回呼內同步拋錯, 不經Promise)
        let finals = [
            ['同步拋錯', () => {
                throw new Error('sync')
            }],
            ['未回傳Promise', () => undefined],
            ['resolve合格回應', () => Promise.resolve([{ mode: 'broadcast', data: 'x' }])],
            ['reject', () => Promise.reject(new Error('boom'))],
        ]
        for (let [name, final] of finals) {
            for (let { label, withToken, asyncToken } of variants) {
                it(`${label}, 停止後${name}: stop為最後一個通知`, async function() {
                    let o = { cli: null }
                    let r = gen({
                        stopOn: () => false,
                        withToken,
                        asyncToken,
                        fnRound: () => {
                            o.cli.clearBroadcast()
                            return final()
                        },
                    })
                    o.cli = r.cli
                    await r.tr.wait({ type: 'stop' })
                    await settle()
                    assert.strictEqual(r.conn.nExec, 1) //前提: 已呼叫execute, 停止發生於其內
                    assert.deepStrictEqual(types(r.tr), ['start', 'tick', 'request', 'stop']) //契約: 停止後不再通知
                    assert.strictEqual(r.tr.of({ type: 'stop' })[0].inflight, true) //契約: inflight為停止時有進行中之輪詢
                    assert.deepStrictEqual(r.rec.list, []) //契約: 停止後不派發本套件之事件
                })
            }
        }

        it('未停止而execute同步拋錯者照常: 每輪通知一次result並發一則error, 下一輪照常發出', async function() {
            let { conn, tr, rec } = gen({
                stopOn: () => false,
                timePolling: 20,
                fnRound: (n) => {
                    if (n === 1) {
                        throw new Error('sync')
                    }
                    return Promise.resolve([])
                },
            })
            await tr.wait({ type: 'deliver', name: 'open' })
            assert.deepStrictEqual(tr.of((e) => e.type === 'result' && e.n <= 2).map((e) => [e.n, e.reason]), [[1, 'error'], [2, 'ok']]) //契約: 失敗之輪已收尾, 其後照常
            assert.deepStrictEqual(rec.seq(), ['error', 'openOnce', 'open'])
            assert.ok(conn.nExec >= 2)
        })

    })

    describe('deliver回調內停止(監聽器拋錯之派發): 通報改走診斷輸出而不發error事件', function() {

        it('broadcast監聽器拋錯且deliver之回調內停止: report之via為console(停止後不再發error事件), error監聽器不被呼叫', async function() {
            let funLogs = []
            let { cli, tr } = gen({
                stopOn: (e) => e.type === 'deliver' && e.name === 'broadcast',
                fnRound: () => Promise.resolve([{ mode: 'broadcast', data: 'x' }]),
                extra: {
                    funLog: (label, safe) => {
                        funLogs.push([label, safe])
                    },
                },
            })
            let errs = []
            cli.on('error', (err) => {
                errs.push(err)
            })
            cli.on('broadcast', () => {
                throw new Error('boom')
            })
            await tr.wait({ type: 'report' })
            await settle()
            let from = tr.events.findIndex((e) => e.type === 'deliver' && e.name === 'broadcast')
            assert.deepStrictEqual(tr.events.slice(from).map((e) => ({ ...e })), [
                { type: 'deliver', name: 'broadcast', final: false, ok: false },
                { type: 'stop', inflight: false },
                { type: 'report', src: 'listener', msg: 'listener of event[broadcast] error', via: 'console', name: 'broadcast' },
            ]) //契約: deliver先於其通報; 停止後之通報走診斷輸出(via為console), 此後無任何通知
            assert.deepStrictEqual(errs, []) //契約: 停止後不再發error事件
            assert.strictEqual(funLogs.length, 1) //契約: 該拋錯以診斷輸出通報一次
        })

    })

    describe('回調內不停止者照常', function() {

        it('給了getToken: 首輪依序start、tick、request、result, 各1次execute與getToken, 事件派發如常', async function() {
            let { conn, tr, rec, o } = gen({ stopOn: () => false, withToken: true, fnRound: () => Promise.resolve([{ mode: 'broadcast', data: 'x' }]) })
            await tr.wait({ type: 'deliver', name: 'broadcast' })
            assert.deepStrictEqual(types(tr).slice(0, 4), ['start', 'tick', 'request', 'result']) //契約: 事件順序同未涉及停止者
            assert.strictEqual(tr.of({ type: 'request' })[0].token, true) //契約: request之token為輸入是否帶token(布林)
            assert.strictEqual(conn.nExec, 1)
            assert.strictEqual(o.nToken, 1)
            assert.deepStrictEqual(rec.seq(), ['openOnce', 'open', 'broadcast'])
        })

    })

})
