import assert from 'assert'
import evem from 'wsemi/src/evem.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { waitFor, countTimeout, genConnector, recordClient, genBuses, genNoMethodBus, genBadFuns, genBadOpts, genOkOpts, withCountGetter, withThrowGetter, captureConsole } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約: 前端之通訊物件須為具execute函數之事件物件(例如WConverhpClient); 未給、非事件物件、或無execute函數者永遠無法輪詢, 於建構時即拋錯
//另(WServBroadcastClient之JSDoc): 事件物件須具emit與on; timePolling為1至2147483647(計時器上限)之整數或數字字串, 超出範圍與其他無效值取預設2000;
//建構失敗(例如通訊物件不可擴充)時不殘留輪詢計時器; 進度回呼不取參數; 執行環境須內建AbortController, 否則建構時拋錯(見unit-client-abort-noac.test.mjs);
//opt須為一般物件(undefined與null視為未給), 否則建構時拋錯; 各選項只於建構時讀取一次; opt.debug恰為true時, 未宣告之鍵與給了而無效致取預設之鍵各提示一次;
//通訊物件上之clientId為長度1至128之字串者照用, 不合者隨機產生(給了而不合者, opt.debug恰為true時提示一次, 不含值)


let delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

//checkThrow, 建構時應拋出指定訊息之錯誤
let checkThrow = (inst, msg) => {
    assert.throws(() => {
        WServBroadcastClient(inst)
    }, (err) => {
        return err instanceof Error && err.message === msg
    })
}


//made, 本檔各案所建立者(預期建構拋錯者契約成立時不會登記), 於afterEach一律停止(停止可重複呼叫)
let made = []

//checkFail, 建構須拋出恰為msg之錯誤, 且不留下計時器與掛載屬性
let checkFail = (inst, opt, msg, name) => {
    let n0 = countTimeout()
    assert.throws(() => {
        made.push(WServBroadcastClient(inst, opt))
    }, (err) => err.message === msg, name)
    assert.strict.equal(countTimeout(), n0, `${name}: 不留計時器`) //契約: 建構失敗時不殘留輪詢計時器
    assert.strict.equal(inst.clearBroadcast, undefined, `${name}: 不掛載clearBroadcast`) //契約: 先驗後配
}


describe('client construct', function() {

    afterEach(function() {
        made.forEach((cli) => {
            cli.clearBroadcast()
        })
        made.length = 0
    })

    it('emit非函數, 或emit、on、execute為async generator函數或已撤銷之Proxy時, 建構即拋錯且不留下任何資源', function() {
        let cases = [['1', 1], ['字串', 'x'], ['null', null], ['{}', {}]].map(([name, v]) => [`emit為${name}`, 'emit', v])
        for (let key of ['emit', 'on', 'execute']) {
            for (let [name, v] of genBadFuns()) {
                cases.push([`${key}為${name}`, key, v])
            }
        }
        for (let [name, key, v] of cases) {
            let ev = genConnector(() => Promise.resolve([]))
            ev[key] = v
            let msg = key === 'execute' ? 'instWConverClient.execute is not a function' : 'instWConverClient is not an EventEmitter'
            checkFail(ev, undefined, msg, name) //契約: 須具可用之emit、on與execute
        }
    })

    it('opt不是一般物件時建構即以固定訊息拋錯, 且不留下任何資源', function() {
        for (let [name, opt] of genBadOpts()) {
            checkFail(genConnector(() => Promise.resolve([])), opt, 'invalid opt: must be a readable object', name) //契約: opt須為一般物件
        }
    })

    it('opt為undefined、null、空物件、無原型物件、包一般物件之Proxy時建構成功', async function() {
        for (let [name, opt] of genOkOpts()) {
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), opt)
            made.push(cli)
            assert.ok(await waitFor(() => cli.nExec === 1), `${name}: 應發出首輪`) //契約: undefined與null視為未給
        }
    })

    it('通訊物件與opt皆無效時, 先報通訊物件之錯', function() {
        let ev = evem()
        checkFail(ev, [], 'instWConverClient.execute is not a function', '無execute且opt為陣列') //契約: 檢查順序
    })

    it('各選項只於建構時讀取一次, 其後改動opt不影響', async function() {
        let { opt, reads } = withCountGetter({ logDetail: false, funLog: () => {}, getToken: () => 'tok-1', tokenTimeoutMs: 5000, timePolling: 50, onTrace: () => {} })
        let inputs = []
        let cli = WServBroadcastClient(genConnector((n, func, input) => {
            inputs.push(input)
            return Promise.resolve([])
        }), opt)
        made.push(cli)
        Object.defineProperty(opt, 'getToken', { value: () => 'tok-2' })
        assert.ok(await waitFor(() => inputs.length >= 2))
        assert.deepStrictEqual(inputs.slice(0, 2).map((v) => v.__sysToken__), ['tok-1', 'tok-1']) //契約: 其後改動opt不影響
        assert.deepStrictEqual(reads, { logDetail: 1, funLog: 1, getToken: 1, tokenTimeoutMs: 1, timePolling: 1, onTrace: 1 }) //契約: 各選項只讀取一次
    })

    it('各選項之讀取順序: 業務鍵依宣告之序, 其後為logDetail、funLog, 最後為debug', function() {
        getOptReader.resetWarned()
        let seq = []
        let opt = {}
        for (let [key, v] of Object.entries({ debug: true, funLog: () => {}, logDetail: false, onTrace: () => {}, timePolling: 60000, tokenTimeoutMs: 5000, getToken: () => '' })) {
            Object.defineProperty(opt, key, {
                enumerable: true,
                get: () => {
                    seq.push(key)
                    return v
                },
            })
        }
        made.push(WServBroadcastClient(genConnector(() => Promise.resolve([])), opt))
        assert.deepStrictEqual(seq, ['getToken', 'tokenTimeoutMs', 'timePolling', 'onTrace', 'logDetail', 'funLog', 'debug']) //契約: 各選項只讀取一次, 診斷輸出之設定後於業務鍵
    })

    it('opt.onTrace給了非函數或讀取即拋錯者視為未給, 照常輪詢; 只在opt.debug恰為true時提示一次', async function() {
        let fn = 'w-serv-broadcast WServBroadcastClient'
        let cases = [1, 'fn', {}, true].map((v) => [String(v), () => ({ onTrace: v }), 'invalid'])
        cases.push(['存取器拋錯', () => withThrowGetter({}, 'onTrace'), 'unreadable'])
        for (let [name, genOpt, reason] of cases) {
            for (let debug of [true, undefined, 'true']) {
                getOptReader.resetWarned()
                let logs = []
                for (let i = 0; i < 2; i++) { //連續建構兩次
                    let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), Object.assign(genOpt(), { debug, funLog: (...args) => logs.push(args) }))
                    made.push(cli)
                    assert.ok(await waitFor(() => cli.nExec === 1), name) //契約: 視為未給, 不拋錯
                }
                let expected = [[`[${fn}] invalid opt.onTrace: must be a function, using default none`, { fn, reason, key: 'onTrace' }]]
                assert.deepStrictEqual(logs, debug === true ? expected : [], `${name}, debug=${String(debug)}`) //契約: 同一鍵每行程只提示一次, 不含值
            }
        }
    })

    it('建構期間於提示回調內改寫opt, 不影響其後取用之選項', function() {
        getOptReader.resetWarned()
        let nLog = 0
        let opt = {
            debug: true,
            logDetail: 'x', //無效, 於取用getToken之前即提示
            funLog: () => {
                nLog++
                opt.getToken = 1
            },
            getToken: () => '',
        }
        made.push(WServBroadcastClient(genConnector(() => Promise.resolve([])), opt)) //契約: 各選項之值於建構開始時取定(取用改寫後之值者會拋錯)
        assert.deepStrictEqual([nLog, opt.getToken], [1, 1]) //前提: 提示於建構期間送出, opt已被改寫
    })

    it('opt.debug為true時, 未宣告之鍵與無效之tokenTimeoutMs、timePolling各提示一次; 未恰為true者不提示', function() {
        let fn = 'w-serv-broadcast WServBroadcastClient'
        for (let debug of [true, undefined, false, 'true', 1]) {
            getOptReader.resetWarned()
            let logs = []
            made.push(WServBroadcastClient(genConnector(() => Promise.resolve([])), {
                debug,
                logDetail: false,
                funLog: (...args) => logs.push(args),
                getToken: () => '',
                gettoken: () => '',
                tokenTimeoutMs: 0,
                timePolling: 0,
                onTrace: () => {},
            }))
            let expected = [
                [`[${fn}] invalid opt.gettoken: unknown option, ignored`, { fn, reason: 'unknown', key: 'gettoken' }],
                [`[${fn}] invalid opt.tokenTimeoutMs: must be an integer from 1 to 2147483647, using default 10000`, { fn, reason: 'invalid', key: 'tokenTimeoutMs' }],
                [`[${fn}] invalid opt.timePolling: must be an integer from 1 to 2147483647, using default 2000`, { fn, reason: 'invalid', key: 'timePolling' }],
            ]
            assert.deepStrictEqual(logs, debug === true ? expected : [], `debug=${String(debug)}`) //契約: 只在opt.debug恰為true時提示, 只含鍵名與種類描述
        }
    })

    it('通訊物件之clientId為長度1至128之字串者照用; 129字、空字串與非字串者隨機產生', async function() {
        let getInput = async (clientId) => {
            let inputs = []
            let conn = genConnector((n, func, input) => {
                inputs.push(input)
                return Promise.resolve([])
            })
            conn.clientId = clientId
            made.push(WServBroadcastClient(conn))
            assert.ok(await waitFor(() => inputs.length === 1))
            return inputs[0]
        }
        for (let clientId of ['a', 'x'.repeat(128), '甲'.repeat(128), '🚀'.repeat(64), ' ']) {
            assert.deepStrictEqual(await getInput(clientId), { clientId, mark: '' }) //契約: 長度1至128(UTF-16碼元)之字串照用(不裁切、不去空白)
        }
        for (let clientId of ['x'.repeat(129), '🚀'.repeat(65), '', 123, null, undefined, Object('a')]) {
            let r = (await getInput(clientId)).clientId
            assert.ok(typeof r === 'string' && r.length >= 1 && r.length <= 128 && r !== clientId, `實得: ${String(r).slice(0, 40)}`) //契約: 不合者視為未給而隨機產生
        }
    })

    it('通訊物件之clientId給了而不合者, 只在opt.debug恰為true時提示一次(固定文字, 不含值); 未給與有效者不提示', async function() {
        let fn = 'w-serv-broadcast WServBroadcastClient'
        let expected = [[`[${fn}] invalid instWConverClient.clientId: must be a string of 1 to 128 characters, using default a random value`, { fn, reason: 'invalid', key: 'clientId' }]]
        let run = (clientId, debug) => {
            getOptReader.resetWarned()
            let logs = []
            for (let i = 0; i < 2; i++) { //連續建構兩次
                let conn = genConnector(() => Promise.resolve([]))
                conn.clientId = clientId
                made.push(WServBroadcastClient(conn, { debug, funLog: (...args) => logs.push(args) }))
            }
            return logs
        }
        for (let clientId of ['user-7'.repeat(30), '🚀'.repeat(65), '', 123, Object('a')]) {
            assert.deepStrictEqual(run(clientId, true), expected, String(clientId).slice(0, 12)) //契約: 同一鍵每行程只提示一次, 不含值
            for (let debug of [undefined, false, 'true', 1]) {
                assert.deepStrictEqual(run(clientId, debug), [], `debug=${String(debug)}`) //契約: 只在opt.debug恰為true時提示
            }
        }
        for (let clientId of [undefined, null, 'a', 'x'.repeat(128)]) {
            assert.deepStrictEqual(run(clientId, true), [], String(clientId).slice(0, 12)) //契約: 未給者隨機產生屬正常用法
        }
        getOptReader.resetWarned()
        let calls = await captureConsole(async () => {
            let conn = genConnector(() => Promise.resolve([]))
            conn.clientId = 'user-7'.repeat(30)
            made.push(WServBroadcastClient(conn, { debug: true }))
        }, 'warn')
        assert.deepStrictEqual(calls, [[expected[0][0]]]) //契約: 無opt.funLog時以console.warn輸出
    })

    it('通訊物件之clientId讀取即拋錯者視為未給: 建構成功並以隨機值輪詢, 只讀取一次; 只在opt.debug恰為true時提示一次', async function() {
        let fn = 'w-serv-broadcast WServBroadcastClient'
        let expected = [[`[${fn}] invalid instWConverClient.clientId: must be a string of 1 to 128 characters, using default a random value`, { fn, reason: 'unreadable', key: 'clientId' }]]
        let run = async (inherit, debug) => {
            getOptReader.resetWarned()
            let logs = []
            let inputs = []
            let nRead = 0
            let conn = genConnector((n, func, input) => {
                inputs.push(input)
                return Promise.resolve([])
            })
            let target = conn
            if (inherit) { //於原型鏈插入一層, 不改動eventemitter3之原型
                target = Object.create(Object.getPrototypeOf(conn))
                Object.setPrototypeOf(conn, target)
            }
            Object.defineProperty(target, 'clientId', {
                enumerable: true,
                get: () => {
                    nRead++
                    throw new Error('getter boom')
                },
            })
            made.push(WServBroadcastClient(conn, { debug, funLog: (...args) => logs.push(args) }))
            assert.ok(await waitFor(() => inputs.length === 1))
            let id = inputs[0].clientId
            assert.ok(typeof id === 'string' && id.length >= 1 && id.length <= 128, `實得: ${String(id).slice(0, 40)}`) //契約: 視為未給而隨機產生
            assert.strict.equal(nRead, 1) //契約: 只於建構時讀取一次
            return logs
        }
        for (let inherit of [false, true]) {
            assert.deepStrictEqual(await run(inherit, true), expected) //契約: 固定文字, 不含所拋之值
            assert.deepStrictEqual(await run(inherit, undefined), []) //契約: 只在opt.debug恰為true時提示
        }
    })

    it('具emit、on、execute而沒有自有可列舉鍵之物件(方法在原型上之類別實例)為有效之通訊物件', async function() {
        for (let [name, ev] of genBuses(() => Promise.resolve([{ mode: 'broadcast', data: 'x' }]))) {
            assert.strict.equal(iseobj(ev), false, `前置: ${name}應沒有自有可列舉鍵或非一般標籤`)
            let tr = genTracer()
            let cli = WServBroadcastClient(ev, { timePolling: 50, onTrace: tr.onTrace })
            made.push(cli)
            assert.ok(cli === ev, `${name}: 應回傳同一物件`) //契約: 原樣採用傳入之物件
            let rec = recordClient(cli)
            await tr.wait({ type: 'deliver', name: 'broadcast' })
            cli.clearBroadcast()
            assert.deepStrictEqual(rec.seq().slice(0, 3), ['openOnce', 'open', 'broadcast'], name) //契約: 照常輪詢與派發
        }
        for (let [key, msg] of [
            ['emit', 'instWConverClient is not an effective object'],
            ['on', 'instWConverClient is not an effective object'],
            ['execute', 'instWConverClient.execute is not a function'],
        ]) {
            checkThrow(genNoMethodBus(key), msg) //契約: 缺任一所需函數者仍於建構時拋錯
        }
        let cli = WServBroadcastClient(genNoMethodBus('off'), { timePolling: 60000 })
        made.push(cli)
        assert.strict.equal(typeof cli.clearBroadcast, 'function') //契約: 前端只需emit、on、execute, 缺off者照收(同有自有可列舉鍵者)
    })

    it('已撤銷之Proxy與帶方法之函數不為有效之通訊物件, 以固定訊息拋錯', function() {
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        checkThrow(proxy, 'instWConverClient is not an effective object')
        checkThrow(Object.assign(() => {}, { emit: () => {}, on: () => {}, off: () => {}, execute: () => {} }), 'instWConverClient is not an effective object') //契約: 須為物件
    })

    it('未給通訊物件時建構即拋錯', function() {
        checkThrow(undefined, 'instWConverClient is not an effective object') //契約: 未給
        checkThrow(null, 'instWConverClient is not an effective object') //契約: 未給
        checkThrow({}, 'instWConverClient is not an effective object') //契約: 空物件
        checkThrow('abc', 'instWConverClient is not an effective object') //契約: 非物件
    })

    it('通訊物件非事件物件時建構即拋錯', function() {
        checkThrow({ execute: () => Promise.resolve([]) }, 'instWConverClient is not an EventEmitter') //契約: 無emit
    })

    it('通訊物件無execute函數時建構即拋錯', function() {
        checkThrow(evem(), 'instWConverClient.execute is not a function') //契約: 無execute
        let ev = evem()
        ev.execute = 1
        checkThrow(ev, 'instWConverClient.execute is not a function') //契約: execute非函數
    })

    it('通訊物件有效時建構成功並開始輪詢', async function() {
        let ev = evem()
        ev.execute = () => Promise.resolve([])
        let tr = genTracer()
        let cli = WServBroadcastClient(ev, { timePolling: 50, onTrace: tr.onTrace })
        let opened = false
        cli.on('open', () => {
            opened = true
        })
        await tr.wait({ type: 'deliver', name: 'open' }) //待open送達(以事件而非固定時窗)
        cli.clearBroadcast()
        assert.strict.equal(opened, true) //契約: 有效之通訊物件照常輪詢
        assert.deepStrictEqual(tr.of({ type: 'start' }).map((e) => e.ms), [50]) //契約: 以timePolling為輪詢間隔
        assert.strict.equal(tr.of({ type: 'result' })[0].reason, 'ok') //契約: 首輪為合格回應
    })

    it('通訊物件缺on時建構即拋錯', function() {
        let ev = evem()
        ev.execute = () => Promise.resolve([])
        ev.on = undefined //遮蔽原型之on
        checkThrow(ev, 'instWConverClient is not an EventEmitter') //契約: 事件物件須具emit與on
    })

    it('timePolling為0、負數、非整數、非十進位字串、超出計時器上限或其他無效值時取預設2000', async function() {
        for (let timePolling of [0, -1, 1.5, 'abc', null, '0x10', '0b11', '', true, [50], Infinity, 2147483648]) {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), { timePolling, onTrace: tr.onTrace })
            cli.clearBroadcast()
            assert.deepStrictEqual(tr.of({ type: 'start' }).map((e) => e.ms), [2000], `timePolling=${timePolling}`) //契約: 0與無效值取預設2000
            assert.strict.equal(cli.nExec, 0, `timePolling=${timePolling}`) //契約: 建構當下不輪詢(首輪於建構子回傳後之計時器階段, 見unit-client-first-poll)
        }
    })

    it('timePolling為有效之邊界值與數字字串時照用, 以數值為輪詢間隔', async function() {
        for (let [timePolling, ms] of [[1, 1], ['50', 50], [2147483647, 2147483647], ['2147483647', 2147483647]]) {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), { timePolling, onTrace: tr.onTrace })
            cli.clearBroadcast()
            assert.deepStrictEqual(tr.of({ type: 'start' }).map((e) => e.ms), [ms], `timePolling=${timePolling}`) //契約: 有效範圍含兩端, 數字字串轉為數值
        }
    })

    it('timePolling超過計時器上限時取預設2000, 不發出計時器溢位警告', async function() {
        let warnings = []
        let onWarning = (w) => {
            warnings.push(w.name)
        }
        process.on('warning', onWarning)
        try {
            let tr = genTracer()
            let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), { timePolling: 3000000000, onTrace: tr.onTrace })
            cli.clearBroadcast()
            assert.deepStrictEqual(tr.of({ type: 'start' }).map((e) => e.ms), [2000]) //契約: 超過計時器上限者取預設(不會因溢位改為1ms而密集輪詢)
            assert.strict.equal(cli.nExec, 0)
            await new Promise((resolve) => setImmediate(resolve)) //警告於process.nextTick送達, 先於setImmediate
        }
        finally {
            process.off('warning', onWarning)
        }
        assert.ok(!warnings.includes('TimeoutOverflowWarning'), `不應有TimeoutOverflowWarning, 實得: ${warnings}`) //契約: 超過計時器上限者取預設
    })

    it('通訊物件不可擴充而建構拋錯時, 不殘留輪詢計時器亦不輪詢', async function() {
        let ev = genConnector(() => Promise.resolve([]))
        Object.preventExtensions(ev)
        let n0 = countTimeout()
        assert.throws(() => {
            WServBroadcastClient(ev, { timePolling: 30 })
        })
        assert.strict.equal(countTimeout(), n0) //契約: 建構失敗時不殘留輪詢計時器
        await delay(120)
        assert.strict.equal(ev.nExec, 0) //契約: 建構失敗時不輪詢
    })

    it('通訊物件不帶參數呼叫進度回呼時不使該輪失敗', async function() {
        let cli = WServBroadcastClient(genConnector((n, func, input, cbProgress) => {
            cbProgress()
            return Promise.resolve([])
        }), { timePolling: 30 })
        let rec = recordClient(cli)
        await waitFor(() => rec.count('open') === 1 && cli.nExec >= 2)
        cli.clearBroadcast()
        assert.strict.equal(rec.count('error'), 0) //契約: 進度回呼不取參數
        assert.strict.equal(rec.count('open'), 1) //契約: 該輪照常成為合格回應
    })

})
