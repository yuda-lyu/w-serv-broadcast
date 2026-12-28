import assert from 'assert'
import evem from 'wsemi/src/evem.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { countTimeout, captureConsole, hasCall, recordServer, pollRaw, genBuses, genNoMethodBus, genBadFuns, genBadOpts, genOkOpts, withCountGetter, withThrowGetter } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc): 通訊服務實體須為具emit、on、off函數之eventemitter3事件物件, 有物件而缺emit、on或off時於建構時拋錯,
//且建構失敗時不留下任何計時器與監聽; 未給或非有效物件時改以evem建立不連線之事件物件並印出提示; 停止後可以同一事件物件重新建構;
//opt須為一般物件(undefined與null視為未給), 否則建構時拋錯; 各選項只於建構時讀取一次; opt.debug恰為true時, 未宣告之鍵與給了而無效致取預設之鍵各提示一次


//made, 本檔預期建構拋錯之各案所建立者; 契約成立時不會登記, 紅燈時登記以便afterEach停止
let made = []

//checkFail, 建構須拋出恰為msg之錯誤, 且不留下計時器、監聽與掛載屬性
let checkFail = (inst, opt, msg, name) => {
    let n0 = countTimeout()
    assert.throws(() => {
        made.push(WServBroadcastServer(inst, opt))
    }, (err) => err.message === msg, name)
    assert.strict.equal(countTimeout(), n0, `${name}: 不留計時器`) //契約: 建構失敗時不留下計時器
    assert.strict.equal(inst.listenerCount('execute'), 0, `${name}: 不留監聽`) //契約: 建構失敗時不留下監聽
    for (let key of ['getClients', 'hasClient', 'getMessages', 'broadcast', 'clearBroadcast']) {
        assert.strict.equal(inst[key], undefined, `${name}: 不掛載${key}`) //契約: 先驗後配
    }
}


describe('server construct', function() {

    afterEach(function() {
        made.forEach((srv) => {
            srv.clearBroadcast()
        })
        made.length = 0
    })

    it('emit非函數, 或emit、on、off為async generator函數或已撤銷之Proxy時, 建構即拋錯且不留下任何資源', function() {
        let cases = [['1', 1], ['字串', 'x'], ['null', null], ['{}', {}]].map(([name, v]) => [`emit為${name}`, 'emit', v])
        for (let key of ['emit', 'on', 'off']) {
            for (let [name, v] of genBadFuns()) {
                cases.push([`${key}為${name}`, key, v])
            }
        }
        for (let [name, key, v] of cases) {
            let ev = evem()
            ev[key] = v
            checkFail(ev, undefined, 'instWConverServer is not an EventEmitter', name) //契約: 須具可用之emit、on、off
        }
    })

    it('opt不是一般物件時建構即以固定訊息拋錯, 且不留下任何資源', function() {
        for (let [name, opt] of genBadOpts()) {
            checkFail(evem(), opt, 'invalid opt: must be a readable object', name) //契約: opt須為一般物件
        }
    })

    it('opt為undefined、null、空物件、無原型物件、包一般物件之Proxy時建構成功', async function() {
        for (let [name, opt] of genOkOpts()) {
            let srv = WServBroadcastServer(evem(), opt)
            made.push(srv)
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'c1' }), { resolve: [] }, name) //契約: undefined與null視為未給
        }
    })

    it('通訊物件與opt皆無效時, 先報通訊物件之錯', function() {
        let ev = evem()
        ev.on = undefined
        checkFail(ev, [], 'instWConverServer is not an EventEmitter', 'on缺少且opt為陣列') //契約: 檢查順序
    })

    it('各選項只於建構時讀取一次, 其後改動opt不影響', async function() {
        let nHook = 0
        let { opt, reads } = withCountGetter({
            logDetail: false,
            funLog: () => {},
            verifyPolling: () => {
                nHook++
                return true
            },
            onTrace: () => {},
        })
        let srv = WServBroadcastServer(evem(), opt)
        made.push(srv)
        Object.defineProperty(opt, 'verifyPolling', { value: () => false })
        assert.deepStrictEqual(await pollRaw(srv, { clientId: 'c1' }), { resolve: [] }) //契約: 其後改動opt不影響
        assert.strict.equal(nHook, 1)
        assert.deepStrictEqual(reads, { logDetail: 1, funLog: 1, verifyPolling: 1, onTrace: 1 }) //契約: 各選項只讀取一次
    })

    it('各選項之讀取順序: 業務鍵依宣告之序, 其後為logDetail、funLog, 最後為debug', function() {
        getOptReader.resetWarned()
        let seq = []
        let opt = {}
        for (let [key, v] of Object.entries({ debug: true, funLog: () => {}, logDetail: false, onTrace: () => {}, maxClients: 5, checkTimeoutMs: 5, verifyPolling: () => true })) {
            Object.defineProperty(opt, key, {
                enumerable: true,
                get: () => {
                    seq.push(key)
                    return v
                },
            })
        }
        made.push(WServBroadcastServer(evem(), opt))
        assert.deepStrictEqual(seq, ['verifyPolling', 'checkTimeoutMs', 'maxClients', 'onTrace', 'logDetail', 'funLog', 'debug']) //契約: 各選項只讀取一次, 診斷輸出之設定後於業務鍵
    })

    it('opt.onTrace給了非函數或讀取即拋錯者視為未給, 照常運作; 只在opt.debug恰為true時提示一次', async function() {
        let fn = 'w-serv-broadcast WServBroadcastServer'
        let cases = [1, 'fn', {}, true].map((v) => [String(v), () => ({ onTrace: v }), 'invalid'])
        cases.push(['存取器拋錯', () => withThrowGetter({}, 'onTrace'), 'unreadable'])
        for (let [name, genOpt, reason] of cases) {
            for (let debug of [true, undefined, 'true']) {
                getOptReader.resetWarned()
                let logs = []
                for (let i = 0; i < 2; i++) { //連續建構兩次
                    let srv = WServBroadcastServer(evem(), Object.assign(genOpt(), { debug, verifyPolling: () => true, funLog: (...args) => logs.push(args) }))
                    made.push(srv)
                    assert.deepStrictEqual(await pollRaw(srv, { clientId: 'c1' }), { resolve: [] }, name) //契約: 視為未給, 不拋錯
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
            logDetail: 'x', //無效, 於取用verifyPolling之前即提示
            funLog: () => {
                nLog++
                opt.verifyPolling = 1
            },
            verifyPolling: () => true,
        }
        made.push(WServBroadcastServer(evem(), opt)) //契約: 各選項之值於建構開始時取定(取用改寫後之值者會拋錯)
        assert.deepStrictEqual([nLog, opt.verifyPolling], [1, 1]) //前提: 提示於建構期間送出, opt已被改寫
    })

    it('opt.debug為true時, 未宣告之鍵與無效之checkTimeoutMs、maxClients各提示一次; 未恰為true者不提示', function() {
        let fn = 'w-serv-broadcast WServBroadcastServer'
        let hook = () => true
        for (let debug of [true, undefined, false, 'true', 1]) {
            getOptReader.resetWarned()
            let logs = []
            made.push(WServBroadcastServer(evem(), {
                debug,
                funLog: (...args) => logs.push(args),
                verifyPolling: hook,
                verifypolling: hook,
                checkTimeoutMs: 0,
                maxClients: 0,
            }))
            let expected = [
                [`[${fn}] invalid opt.verifypolling: unknown option, ignored`, { fn, reason: 'unknown', key: 'verifypolling' }],
                [`[${fn}] invalid opt.checkTimeoutMs: must be an integer from 1 to 2147483647, using default 10000`, { fn, reason: 'invalid', key: 'checkTimeoutMs' }],
                [`[${fn}] invalid opt.maxClients: must be an integer from 1 to 2147483647, using default 10000`, { fn, reason: 'invalid', key: 'maxClients' }],
            ]
            assert.deepStrictEqual(logs, debug === true ? expected : [], `debug=${String(debug)}`) //契約: 只在opt.debug恰為true時提示, 只含鍵名與種類描述
        }
    })

    it('opt.debug為true時, 宣告之鍵(皆有效)不提示', function() {
        getOptReader.resetWarned()
        let logs = []
        made.push(WServBroadcastServer(evem(), {
            debug: true,
            logDetail: false,
            funLog: (...args) => logs.push(args),
            verifyPolling: () => true,
            checkTimeoutMs: 2147483647,
            maxClients: 2147483647,
            onTrace: () => {},
        }))
        assert.deepStrictEqual(logs, []) //契約: 只提示未宣告與無效之鍵
    })

    it('缺emit、on或off時建構即拋錯, 且不建立計時器', function() {
        let noOn = evem()
        noOn.on = undefined //遮蔽原型之on
        let noOff = evem()
        noOff.off = undefined //遮蔽原型之off
        let cases = [
            ['無emit', { a: 1 }],
            ['只有emit', { emit: () => true }],
            ['無on', noOn],
            ['無off', noOff],
        ]
        for (let [name, inst] of cases) {
            let n0 = countTimeout()
            assert.throws(() => {
                WServBroadcastServer(inst)
            }, { message: 'instWConverServer is not an EventEmitter' }, name) //契約: 缺emit、on或off時於建構時拋錯
            assert.strict.equal(countTimeout(), n0, `${name}: 不建立計時器`) //契約: 建構失敗時不留下計時器
        }
    })

    it('註冊execute監聽失敗時建構拋錯, 且不建立計時器', function() {
        let ev = evem()
        ev.on = () => {
            throw new Error('on boom')
        }
        let n0 = countTimeout()
        assert.throws(() => {
            WServBroadcastServer(ev)
        }, { message: 'on boom' })
        assert.strict.equal(countTimeout(), n0) //契約: 建構失敗時不留下計時器(先註冊監聽, 後起計時器)
    })

    it('事件物件不可擴充而建構拋錯時, 不留下計時器與execute監聽', function() {
        let ev = evem()
        Object.preventExtensions(ev)
        let n0 = countTimeout()
        assert.throws(() => {
            WServBroadcastServer(ev)
        })
        assert.strict.equal(countTimeout(), n0) //契約: 建構失敗時不留下計時器
        assert.strict.equal(ev.listenerCount('execute'), 0) //契約: 建構失敗時不留下監聽(先指派屬性, 後註冊監聽)
    })

    it('未給或非有效物件時改以evem建立不連線之事件物件並印出提示', async function() {
        for (let inst of [undefined, null, 'abc', {}]) {
            let srv = null
            let logs = await captureConsole(async () => {
                srv = WServBroadcastServer(inst)
            }, 'log')
            assert.ok(hasCall(logs, 'instWConverServer is not an effective object'), `${JSON.stringify(inst)}: 應印出提示`) //契約: 未給或非有效物件時印出提示
            assert.strict.equal(srv.listenerCount('execute'), 1) //契約: 改以evem建立之事件物件, 可由emit('execute', ...)手動驅動
            let r = await pollRaw(srv, { clientId: 'c1' })
            assert.deepStrictEqual(r, { resolve: [] }) //契約: 不連線之事件物件照常回應手動驅動之輪詢
            srv.clearBroadcast()
        }
    })

    it('未給通訊物件而選項給錯者, 建構拋錯且不輸出改用事件物件之提示', async function() {
        let cases = [
            ['opt為陣列', [], 'invalid opt: must be a readable object'],
            ['verifyPolling非函數', { verifyPolling: 123 }, 'invalid opt.verifyPolling: must be a function'],
            ['verifyPolling讀取即拋錯', withThrowGetter({}, 'verifyPolling'), 'invalid opt.verifyPolling: must be a function'],
        ]
        for (let [name, opt, msg] of cases) {
            for (let inst of [undefined, null, 'abc', {}]) {
                let logs = await captureConsole(async () => {
                    assert.throws(() => {
                        made.push(WServBroadcastServer(inst, opt))
                    }, (err) => err.message === msg, name) //契約: 給錯者拋固定訊息
                }, 'log')
                assert.deepStrictEqual(logs, [], name) //契約: 全部選項之檢測通過後才輸出提示(並未改用)
            }
            let logs = []
            assert.throws(() => {
                made.push(WServBroadcastServer(null, { verifyPolling: 123, funLog: (...args) => logs.push(args) }))
            })
            assert.deepStrictEqual(logs, []) //契約: 經opt.funLog輸出者亦同
        }
    })

    it('未給通訊物件者, 改用事件物件之提示恰輸出一次, 晚於各選項給錯之提示, 早於未設驗證之提示', function() {
        getOptReader.resetWarned()
        let logs = []
        made.push(WServBroadcastServer(null, { debug: true, maxClients: 0, onTrace: 1, funLog: (...args) => logs.push(args) }))
        assert.deepStrictEqual(logs.map((args) => args[0].replace(/^(\[.+?\] invalid opt\.\w+|\[.+?\] no verification|instWConverServer is not an effective object).*$/, '$1')), [
            '[w-serv-broadcast WServBroadcastServer] invalid opt.maxClients',
            '[w-serv-broadcast WServBroadcastServer] invalid opt.onTrace',
            'instWConverServer is not an effective object',
            '[w-serv-broadcast] no verification',
        ]) //契約: 全部選項之檢測通過後才輸出提示
    })

    it('具emit、on、off而沒有自有可列舉鍵之物件(方法在原型上之類別實例)為有效之通訊物件, 不改用他者', async function() {
        for (let [name, ev] of genBuses()) {
            assert.strict.equal(iseobj(ev), false, `前置: ${name}應沒有自有可列舉鍵或非一般標籤`)
            let logs = []
            let tr = genTracer()
            let srv = WServBroadcastServer(ev, { onTrace: tr.onTrace, funLog: (...args) => logs.push(args[0]) })
            made.push(srv)
            assert.ok(srv === ev, `${name}: 應回傳同一物件`) //契約: 原樣採用傳入之物件
            assert.ok(!hasCall(logs.map((v) => [v]), 'is not an effective object'), name) //契約: 有效者不提示
            let ms = recordServer(srv)
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'c1' }), { resolve: [] }, name) //契約: 監聽掛於傳入之物件
            await tr.wait({ type: 'deliver', name: 'clientChange' })
            assert.deepStrictEqual(ms, ['enter|c1', 'change|1'], name) //契約: 事件由傳入之物件派發
            srv.clearBroadcast()
            assert.strict.equal(ev.count('execute'), 0, name) //契約: 停止時移除所掛之監聽
        }
    })

    it('沒有自有可列舉鍵而缺emit、on或off者, 與已撤銷之Proxy、帶方法之函數, 照未給者改用事件物件並提示', async function() {
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        let cases = [
            ['缺emit', genNoMethodBus('emit')],
            ['缺on', genNoMethodBus('on')],
            ['缺off', genNoMethodBus('off')],
            ['已撤銷之Proxy', proxy],
            ['帶方法之函數', Object.assign(() => {}, { emit: () => {}, on: () => {}, off: () => {} })],
        ]
        for (let [name, inst] of cases) {
            let logs = []
            let srv = WServBroadcastServer(inst, { funLog: (...args) => logs.push(args) })
            made.push(srv)
            assert.ok(srv !== inst, name) //契約: 不合者改用新建之事件物件
            assert.ok(hasCall(logs, 'instWConverServer is not an effective object'), name) //契約: 印出提示
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'c1' }), { resolve: [] }, name)
        }
    })

    it('停止後以同一事件物件重新建構可正常運作', async function() {
        let ev = evem()
        let tr1 = genTracer()
        let s1 = WServBroadcastServer(ev, { onTrace: tr1.onTrace })
        await pollRaw(s1, { clientId: 'c1' })
        await tr1.wait({ type: 'deliver', name: 'clientChange', final: false }) //c1之進入已送達
        s1.clearBroadcast()
        await tr1.wait({ type: 'deliver', name: 'clientChange', final: true }) //舊實體之補發(clientLeave、clientChange)於停止後脫勾送達, 且與新實體共用同一事件物件, 待其送達後再重建
        let tr2 = genTracer()
        let s2 = WServBroadcastServer(ev, { onTrace: tr2.onTrace })
        let ms = recordServer(s2)
        let r = await pollRaw(s2, { clientId: 'c2' })
        await tr2.wait({ type: 'deliver', name: 'clientChange', final: false }) //c2之進入已送達
        assert.deepStrictEqual(r, { resolve: [] }) //契約: 重新建構之實體照常回應輪詢
        assert.deepStrictEqual(ms, ['enter|c2', 'change|1']) //契約: 重新建構之實體只追蹤自己之客戶端
        assert.strict.equal(ev.listenerCount('execute'), 1) //契約: 停止已移除舊實體之監聽
        s2.clearBroadcast()
    })

})
