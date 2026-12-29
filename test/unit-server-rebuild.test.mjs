import assert from 'assert/strict'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { recordServer, pollRaw, flush } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc @param instWConverServer與README〈Going offline (clientLeave)〉, 規則帳本R08):
//B1 clearBroadcast返回後即可於同一事件物件重建, 不必等待: 前一實體停止時補發而尚未送達之clientLeave與clientChange, 於建構子內先行送出, 其後才掛載新實體;
//B2 故重建後才掛上之監聽收不到前一實體之事件;
//B3 重建前已掛於該事件物件之監聽照常收到, 內容、次序與次數不變(每則恰一次);
//B4 選項給錯而建構拋錯者不送出, 照原時點送達; 監聽器拋錯不中斷建構;
//B5 只及於同一事件物件


//made, 本檔建立之實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//gen, 於ev建構伺服端, 診斷輸出記於回傳之logs
let gen = (ev, opt = {}) => {
    let tr = genTracer()
    let logs = []
    let srv = WServBroadcastServer(ev, { onTrace: tr.onTrace, funLog: (...args) => logs.push(args), verifyPolling: () => true, ...opt })
    made.push(srv.clearBroadcast)
    return { srv, tr, logs }
}

//genStopped, 於ev建構伺服端並使ids各自進入, 事件皆已送達後才停止; onEnter於停止之前呼叫(供掛監聽), 回傳{ tr, logs }
let genStopped = async (ev, ids, onEnter = () => {}) => {
    let { srv, tr, logs } = gen(ev)
    for (let clientId of ids) {
        await pollRaw(srv, { clientId })
    }
    await tr.wait({ type: 'deliver', name: 'clientChange' }, ids.length)
    onEnter()
    srv.clearBroadcast()
    return { tr, logs }
}

//settle, 於新實體使clientId進入並等其事件送達: 前一實體之補發若仍在排定中, 其計時器排定在先, 必先於此觸發
let settle = async ({ srv, tr }, clientId) => {
    assert.deepEqual(await pollRaw(srv, { clientId, mark: null }), { resolve: [] })
    await tr.wait({ type: 'deliver', name: 'clientChange', final: false })
    await flush()
}


describe('server rebuild on the same emitter', function() {

    afterEach(function() {
        made.forEach((stop) => stop())
        made.length = 0
    })

    it('停止後立即重建, 重建後才掛上之監聽只收到新實體之事件', async function() {
        let ev = evem()
        await genStopped(ev, ['c1', 'c2'])
        let s2 = gen(ev)
        let ms = recordServer(s2.srv)
        await settle(s2, 'c3')
        assert.deepEqual(ms, ['enter|c3', 'change|1']) //契約B2
    })

    it('重建前已掛之監聽, 於建構子返回前依原次序收到全部補發, 其後不再重複; 監聽內所見為前一實體已停止之狀態', async function() {
        let ev = evem()
        let ms = null
        let seen = []
        let { tr } = await genStopped(ev, ['c1', 'c2'], () => {
            ms = recordServer(ev)
            ev.on('clientLeave', (clientId, data) => {
                seen.push([data, ev.hasClient(clientId), ev.getClients(), ev.getMessages(), ev.listenerCount('execute')])
            })
        })
        assert.deepEqual(ms, []) //契約: 停止時之補發脫勾派發, 停止當下尚未送達
        let s2 = gen(ev)
        let finals = ['leave|c1', 'change|1', 'leave|c2', 'change|0']
        assert.deepEqual(ms, finals) //契約B1、B3
        assert.deepEqual(seen, [
            [{ clientId: 'c1' }, false, [], {}, 0],
            [{ clientId: 'c2' }, false, [], {}, 0],
        ]) //契約B1: 送出時新實體尚未掛載
        assert.deepEqual(tr.of({ type: 'deliver', final: true }).map((e) => [e.name, e.ok]), [['clientLeave', true], ['clientChange', true], ['clientLeave', true], ['clientChange', true]]) //契約: 前一實體之onTrace照常通知補發之送達
        await settle(s2, 'c3')
        assert.deepEqual(ms, [...finals, 'enter|c3', 'change|1']) //契約B3: 每則恰一次
        assert.equal(tr.count({ type: 'deliver', final: true }), 4)
    })

    it('補發已送達之後才重建者, 不再送出', async function() {
        let ev = evem()
        let ms = null
        let { tr } = await genStopped(ev, ['c1', 'c2'], () => {
            ms = recordServer(ev)
        })
        await tr.wait({ type: 'deliver', name: 'clientChange', final: true }, 2)
        let finals = ['leave|c1', 'change|1', 'leave|c2', 'change|0']
        assert.deepEqual(ms, finals) //契約: 未重建者照原時點送達
        let s2 = gen(ev)
        assert.deepEqual(ms, finals) //契約B3
        await settle(s2, 'c3')
        assert.deepEqual(ms, [...finals, 'enter|c3', 'change|1'])
    })

    it('於補發之clientLeave監聽內重建者, 其餘各則於建構子返回前送出, 每則恰一次', async function() {
        let ev = evem()
        let ms = null
        let s2 = null
        let after = null
        let { tr } = await genStopped(ev, ['c1', 'c2'], () => {
            ms = recordServer(ev)
            ev.on('clientLeave', () => {
                if (s2 === null) {
                    s2 = {} //只重建一次: 建構子內送出其餘者時本監聽會再被呼叫
                    s2 = gen(ev)
                    after = ms.slice()
                }
            })
        })
        await tr.wait({ type: 'deliver', name: 'clientChange', final: true }, 2)
        let finals = ['leave|c1', 'change|1', 'leave|c2', 'change|0']
        assert.deepEqual(after, finals) //契約B1、B3
        await settle(s2, 'c3')
        assert.deepEqual(ms, [...finals, 'enter|c3', 'change|1'])
    })

    it('先行送出時, 監聽內又於同一事件物件建構者, 每則仍恰一次', async function() {
        let ev = evem()
        let ms = null
        let nested = false
        await genStopped(ev, ['c1', 'c2'], () => {
            ms = recordServer(ev)
            ev.on('clientLeave', () => {
                if (!nested) {
                    nested = true
                    gen(ev).srv.clearBroadcast() //內層之建構先行送出其餘各則後停止, 外層接續掛載
                }
            })
        })
        let s2 = gen(ev)
        assert.equal(nested, true)
        let finals = ['leave|c1', 'change|1', 'leave|c2', 'change|0']
        assert.deepEqual(ms, finals) //契約B1、B3: 內層已送出者, 外層不再送出
        await settle(s2, 'c3')
        assert.deepEqual(ms, [...finals, 'enter|c3', 'change|1'])
    })

    it('選項給錯而建構拋錯者不送出補發, 補發照原時點送達', async function() {
        let ev = evem()
        let ms = null
        let { tr } = await genStopped(ev, ['c1'], () => {
            ms = recordServer(ev)
        })
        assert.throws(() => gen(ev, { verifyPolling: 1 }), { message: 'invalid opt.verifyPolling: must be a function' })
        assert.deepEqual(ms, []) //契約B4: 建構失敗者沒有作用
        await tr.wait({ type: 'deliver', name: 'clientChange', final: true })
        assert.deepEqual(ms, ['leave|c1', 'change|0'])
    })

    it('先行送出時監聽器拋錯, 不中斷建構與其餘各則, 由前一實體之診斷輸出通報', async function() {
        let ev = evem()
        let ms = null
        let { logs } = await genStopped(ev, ['c1'], () => {
            ms = recordServer(ev)
            ev.on('clientLeave', () => {
                throw new Error('boom-leave')
            })
        })
        let s2 = gen(ev)
        assert.deepEqual(ms, ['leave|c1', 'change|0']) //契約B4
        assert.deepEqual(logs.map((args) => [args[0], args[1].name]), [['[w-serv-broadcast] listener of event[clientLeave] error', 'clientLeave']]) //契約: 停止後之監聽器拋錯以診斷輸出輸出
        await settle(s2, 'c2')
        assert.deepEqual(ms, ['leave|c1', 'change|0', 'enter|c2', 'change|1'])
    })

    it('只送出同一事件物件之補發, 其他事件物件者照原時點送達', async function() {
        let evA = evem()
        let evB = evem()
        let msA = null
        let { tr } = await genStopped(evA, ['a1'], () => {
            msA = recordServer(evA)
        })
        gen(evB)
        assert.deepEqual(msA, []) //契約B5
        await tr.wait({ type: 'deliver', name: 'clientChange', final: true })
        assert.deepEqual(msA, ['leave|a1', 'change|0'])
    })

})
