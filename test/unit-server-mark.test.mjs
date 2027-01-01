import assert from 'assert/strict'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { startPoll, advance, flush, withCountGetter } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc, 記號協定):
//M1 前端以輸入之mark帶其所知之記號(未知為空字串); mark為字串時, 以取走訊息前之記號比對, 非空且不同者判為遺失(missed為true);
//M2 取走後之記號與前端所給不同, 或判為遺失者, 回覆之首則為{ mode: 'mark', data: { mark, missed } }, 其餘回覆只含訊息;
//M3 每輪皆比對, 直到前端帶回正確之記號為止皆告知(告知之回覆亦可能遺失);
//M4 記號隨佇列建立而新產生(離線後重新進入、伺服端重建者皆不同), 有取走訊息者變更, 沒有者不變;
//M5 mark非字串者(不帶記號之前端)回覆只含訊息;
//M6 比對與取走在同一段同步流程, 以處理當下之佇列為準; 注入verifyPolling者, 其值取自同一份輸入複本;
//M7 前端所給之值不留存、不輸出


//made, 本檔建立之伺服端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//gen, 建構伺服端(診斷輸出交給不作用之函數, 免印未設驗證之提示)
let gen = (opt = {}) => {
    let srv = WServBroadcastServer(evem(), { funLog: () => {}, ...opt })
    made.push(srv)
    return srv
}

//ask, 以指定記號輪詢一次(未提供verifyPolling者為同步處理), 回傳該次之回覆
let ask = (srv, mark, clientId = 'a') => {
    let outs = startPoll(srv, { clientId, mark })
    assert.equal(outs.length, 1, '前置: 未提供verifyPolling時應同步回覆恰一次')
    assert.ok(Array.isArray(outs[0].resolve), `前置: 應放行, 實得: ${JSON.stringify(outs)}`)
    return outs[0].resolve
}

//first, 首次輪詢, 回傳伺服端所告知之記號
let first = (srv, clientId = 'a') => {
    let res = ask(srv, '', clientId)
    assert.equal(res.length, 1, '前置: 首次輪詢之回覆應只有記號')
    return res[0].data.mark
}

//msg, 廣播訊息於回覆內之形狀
let msg = (data) => ({ mode: 'broadcast', data })

//tell, 告知記號之形狀
let tell = (mark, missed) => ({ mode: 'mark', data: { mark, missed } })


describe('server mark', function() {

    afterEach(function() {
        made.forEach((srv) => {
            srv.clearBroadcast()
        })
        made.length = 0
        mock.timers.reset()
    })

    it('首次輪詢(記號為空字串)告知記號且不判為遺失; 帶回相同記號而無訊息者回覆空陣列', function() {
        let srv = gen()
        let res = ask(srv, '')
        let mark = res[0].data.mark
        assert.deepEqual(res, [tell(mark, false)]) //契約M1、M2: 未知記號者告知現行記號, 不判為遺失
        assert.equal(typeof mark, 'string') //契約M1: 記號為字串
        assert.notEqual(mark, '') //契約M1: 空字串保留給未知
        for (let i = 0; i < 3; i++) {
            assert.deepEqual(ask(srv, mark), [], `第${i + 2}輪`) //契約M2、M4: 沒有取走訊息者記號不變, 不告知
        }
    })

    it('有取走訊息者告知新記號且不判為遺失, 記號為首則、其後為各訊息; 帶回新記號者不再告知', function() {
        let srv = gen()
        let m0 = first(srv)
        srv.broadcast('v1')
        srv.broadcast({ k: 2 })
        let res = ask(srv, m0)
        let m1 = res[0].data.mark
        assert.deepEqual(res, [tell(m1, false), msg('v1'), msg({ k: 2 })]) //契約M2: 首則為記號, 其餘為訊息
        assert.notEqual(m1, m0) //契約M4: 有取走訊息者記號變更
        assert.deepEqual(ask(srv, m1), []) //契約M2: 前端已帶回現行記號
        srv.broadcast('v3')
        let res3 = ask(srv, m1)
        assert.notEqual(res3[0].data.mark, m1) //契約M4: 每批皆變更
        assert.deepEqual(res3, [tell(res3[0].data.mark, false), msg('v3')])
    })

    it('回覆遺失(前端仍帶取走前之記號)者判為遺失; 告知之回覆亦遺失時每輪再告知, 帶回正確記號後即不再告知', function() {
        let srv = gen()
        let m0 = first(srv)
        srv.broadcast('v1')
        let lost = ask(srv, m0) //此回覆當作於途中遺失, 前端仍只知m0
        let m1 = lost[0].data.mark
        for (let i = 0; i < 3; i++) {
            assert.deepEqual(ask(srv, m0), [tell(m1, true)], `第${i + 1}次告知`) //契約M1、M3: 非空且不同者判為遺失, 告知之回覆亦可能遺失故每輪皆告知
        }
        assert.deepEqual(ask(srv, m1), []) //契約M3: 前端已帶回正確之記號
    })

    it('判為遺失之同一次回覆仍含新訊息, 記號為首則', function() {
        let srv = gen()
        let m0 = first(srv)
        srv.broadcast('v1')
        ask(srv, m0) //遺失
        srv.broadcast('v2')
        let res = ask(srv, m0)
        let m2 = res[0].data.mark
        assert.deepEqual(res, [tell(m2, true), msg('v2')]) //契約M2: 首則為記號, 其後之訊息照常送達
        assert.deepEqual(ask(srv, m2), []) //契約M3
    })

    it('取走訊息後之複製失敗者該次輪詢被拒絕, 下一輪判為遺失', function() {
        let nSet = 0
        class Fragile {
            get x() {
                return undefined
            }

            set x(v) {
                nSet++
                if (nSet === 2) { //第1次為broadcast之複製, 第2次為輪詢取走時之複製
                    throw new Error('copy boom')
                }
                Object.defineProperty(this, 'x', { value: v, enumerable: true, configurable: true, writable: true })
            }
        }
        let srv = gen()
        let errs = []
        srv.on('error', (e) => errs.push(e))
        let m0 = first(srv)
        srv.broadcast(Object.defineProperty(new Fragile(), 'x', { value: 1, enumerable: true }))
        assert.deepEqual(startPoll(srv, { clientId: 'a', mark: m0 }), [{ reject: '[sys:polling] error' }]) //契約: 處理失敗者以固定訊息拒絕
        assert.equal(nSet, 2, '前置: 失敗應發生於取走時之複製')
        let res = ask(srv, m0)
        assert.equal(res.length, 1)
        assert.deepEqual(res[0].data.missed, true) //契約M1: 已取走而未送達者由下一輪得知
    })

    it('離線後重新進入者判為遺失(期間沒有廣播亦然), 記號為新產生者', async function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
        let tr = genTracer()
        let srv = gen({ onTrace: tr.onTrace })
        let m0 = first(srv)
        for (let i = 0; i < 20000 && tr.count({ type: 'deliver', name: 'clientLeave' }) === 0; i++) { //上限只防懸置
            advance(1) //推進至在線逾時而離線之通知已送達(以觀察回調判斷, 不以時間判斷)
            await flush()
        }
        assert.equal(srv.hasClient('a'), false, '前置: 應已離線')
        let res = ask(srv, m0)
        let m1 = res[0].data.mark
        assert.deepEqual(res, [tell(m1, true)]) //契約M1、M4: 佇列已重建, 期間是否有廣播已無從得知, 一律判為遺失
        assert.notEqual(m1, m0) //契約M4: 記號新產生
        assert.deepEqual(ask(srv, m1), []) //契約M3
    })

    it('伺服端重建後, 以先前之記號輪詢者判為遺失; 兩實體於相同歷程下之記號不同', function() {
        let srv1 = gen()
        let old = first(srv1)
        srv1.clearBroadcast()
        let srv2 = gen()
        let res = ask(srv2, old)
        let now = res[0].data.mark
        assert.deepEqual(res, [tell(now, true)]) //契約M1、M4
        assert.notEqual(now, old) //契約M4: 只以批數為記號者, 兩實體歷程相同時會相等而漏報
        assert.notEqual(first(srv2, 'b'), now) //契約M4: 各前端之記號亦不同
    })

    it('記號不符者, 即使恰等於取走後之記號仍判為遺失', function() {
        let srv = gen()
        let m0 = first(srv)
        srv.broadcast('v1')
        let ahead = m0.replace(/0$/, '1') //前端所給之值不可信: 取走後之記號可由現行者推得
        assert.deepEqual(ask(srv, ahead), [tell(ahead, true), msg('v1')]) //契約M1、M2: 以取走前之記號比對, 判為遺失者一律告知(所給之值恰為取走後之記號)
    })

    it('mark非字串者回覆只含訊息, 不告知記號', function() {
        let srv = gen()
        for (let mark of [undefined, null, 0, 1, true, {}, []]) {
            let tag = String(JSON.stringify(mark))
            assert.deepEqual(ask(srv, mark), [], tag) //契約M5
            srv.broadcast('v1')
            assert.deepEqual(ask(srv, mark), [msg('v1')], tag) //契約M5
        }
        assert.deepEqual(startPoll(srv, { clientId: 'b' }), [{ resolve: [] }]) //契約M5: 輸入恰為{ clientId }之前端
    })

    it('兩個帶相同記號之在途輪詢以相反次序處理時, 先處理者取得訊息, 後處理者判為遺失; 前端採用任一回覆皆不漏報', async function() {
        for (let [name, pick] of [['採用取得訊息者', 1], ['採用未取得訊息者', 0]]) {
            let gates = []
            let srv = gen({ verifyPolling: () => new Promise((resolve) => gates.push(resolve)) })
            let go = async (mark) => {
                let outs = startPoll(srv, { clientId: 'a', mark })
                gates.shift()(true)
                await flush()
                return outs[0].resolve
            }
            let m0 = (await go(''))[0].data.mark
            srv.broadcast('v1')
            let outs = [startPoll(srv, { clientId: 'a', mark: m0 }), startPoll(srv, { clientId: 'a', mark: m0 })] //同一輪之逾時重試: 兩筆輸入相同
            gates[1](true) //後送者先處理
            await flush()
            gates[0](true)
            await flush()
            gates.length = 0
            let m1 = outs[1][0].resolve[0].data.mark
            assert.deepEqual(outs[1], [{ resolve: [tell(m1, false), msg('v1')] }], name) //契約M6: 先處理者取得訊息
            assert.deepEqual(outs[0], [{ resolve: [tell(m1, true)] }], name) //契約M6: 後處理者以處理當下之佇列比對, 判為遺失
            let used = outs[pick][0].resolve[0].data.mark
            assert.deepEqual(await go(used), [], name) //契約M3: 採用任一回覆者其後皆帶正確之記號
        }
    })

    it('注入verifyPolling者, 驗證期間輸入之記號被改動不影響比對', async function() {
        let gates = []
        let seen = []
        let srv = gen({
            verifyPolling: (input) => {
                seen.push(input.mark)
                input.mark = 'changed-by-hook'
                return new Promise((resolve) => gates.push(resolve))
            },
        })
        let input = { clientId: 'a', mark: '' }
        let outs = startPoll(srv, input)
        input.mark = 'changed-outside'
        gates.shift()(true)
        await flush()
        let m0 = outs[0].resolve[0].data.mark
        assert.deepEqual(outs, [{ resolve: [tell(m0, false)] }]) //契約M6: 以檢查時之值(空字串)比對, 不判為遺失
        assert.deepEqual(seen, ['']) //契約: 交給鉤子之輸入含mark
    })

    it('注入verifyPolling者, 輸入之記號只讀取一次, 與交給鉤子者為同一份複本', async function() {
        let seen = []
        let srv = gen({
            verifyPolling: (input) => {
                seen.push(input.mark)
                return true
            },
        })
        let { opt: input, reads } = withCountGetter({ clientId: 'a', mark: '' })
        let outs = startPoll(srv, input)
        await flush()
        assert.equal(outs.length, 1, '前置: 應已回覆')
        assert.deepEqual(reads, { clientId: 1, mark: 1 }) //契約M6: 只於複製時讀取一次, 其後不再讀原輸入
        assert.deepEqual(seen, ['']) //契約M6
    })

    it('被拒絕之輪詢不取走訊息, 亦不變更記號', async function() {
        let pass = true
        let srv = gen({ verifyPolling: () => pass })
        srv.on('error', () => {}) //拒絕之通知不於本案驗證
        let go = async (mark) => {
            let outs = startPoll(srv, { clientId: 'a', mark })
            await flush()
            return outs[0]
        }
        let m0 = (await go('')).resolve[0].data.mark
        srv.broadcast('v1')
        pass = false
        assert.deepEqual(await go(m0), { reject: '[sys:polling] permission denied' }) //契約: 拒絕者只回固定訊息, 不含記號
        pass = true
        let r = await go(m0)
        assert.deepEqual(r, { resolve: [tell(r.resolve[0].data.mark, false), msg('v1')] }) //契約M4: 拒絕者未取走訊息, 其後不判為遺失
    })

    it('前端所給之記號不留存、不輸出; getMessages只含訊息', async function() {
        let tr = genTracer()
        let logs = []
        let evs = []
        let srv = gen({ onTrace: tr.onTrace, funLog: (...args) => logs.push(args) })
        for (let name of ['clientEnter', 'clientLeave', 'clientChange', 'error']) {
            srv.on(name, (...args) => evs.push(args))
        }
        let given = 'given-mark-777'
        let res = ask(srv, given)
        srv.broadcast('v1')
        await tr.wait({ type: 'deliver', name: 'clientChange' })
        assert.equal(res[0].data.missed, true, '前置: 所給之值應已參與比對')
        assert.deepEqual(srv.getMessages(), { a: [msg('v1')] }) //契約: getMessages只含尚未取走之訊息
        assert.deepEqual(srv.getClients().map((v) => v.data), [{ clientId: 'a' }]) //契約M7: 在線資料恆為{ clientId }
        srv.clearBroadcast()
        await tr.wait({ type: 'deliver', name: 'clientLeave' })
        let all = JSON.stringify([res, tr.events, logs, evs])
        assert.ok(all.includes('clientEnter'), '前置: 應已收集到事件')
        assert.ok(!all.includes(given), all) //契約M7: 回覆、事件、觀察回調與診斷輸出皆不含前端所給之值
    })

})
