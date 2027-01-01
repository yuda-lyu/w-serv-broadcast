import assert from 'assert'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { recordServer, advance } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc, opt.onTrace與clearBroadcast; 規則帳本R16):
//opt.onTrace之回調於內部事件發生當下同步呼叫, 使用端可能在回調內呼叫clearBroadcast; 停止後不再派發本套件之事件、不再通知(除停止當下已在進行之那次派發之deliver與report與補發事件外)
//伺服端各trace站點之其後動作皆已由派發閘門(eeEmit於排定與派發當下判斷已停止)與停止之釋放涵蓋: 本檔釘住「於alive之enter、leave與prune之回調內停止」之結果(盤點見規則帳本R16站點表)


//nextMacro, 讓出至其後之計時器階段: 先於本呼叫排定之setTimeout(…, 0)皆已觸發
let nextMacro = () => new Promise((resolve) => setTimeout(resolve, 0))

//settle, 讓出已排入之微任務(setImmediate於微任務清空後才觸發)與其後之兩個計時器階段; 用於否定斷言之觀察窗
let settle = async () => {
    await new Promise((resolve) => setImmediate(resolve))
    await nextMacro()
    await nextMacro()
}

//poll, 模擬一次前端輪詢: 與w-conver-hapi派發execute之參數形狀相同(func, input, pm)
let poll = (srv, clientId) => {
    srv.emit('execute', '[sys:polling]', { clientId }, { resolve: () => {}, reject: () => {} })
}

//noTick, 濾掉在線偵測每50ms一次之tick事件
let noTick = (events) => events.filter((e) => !(e.type === 'alive' && e.evType === 'tick'))

//gen, 建構伺服端; stopOn(e)為真之onTrace事件於回調內呼叫clearBroadcast
let gen = (stopOn) => {
    let tr = genTracer({ msCap: 5000 })
    let ref = { srv: null }
    let srv = WServBroadcastServer(evem(), {
        onTrace: (e) => {
            tr.onTrace(e)
            if (stopOn(e)) {
                ref.srv.clearBroadcast()
            }
        },
    })
    ref.srv = srv
    return { srv, tr, ms: recordServer(srv) }
}


describe('server stop inside onTrace callback', function() {

    it('alive之enter回調內停止: clientEnter與clientChange不派發(派發閘門), 無須補發, 其後無任何通知', async function() {
        let { srv, tr, ms } = gen((e) => e.type === 'alive' && e.evType === 'enter')
        try {
            poll(srv, 'c1')
            await tr.wait({ type: 'stop' })
            await settle()
            assert.deepStrictEqual(noTick(tr.events).map((e) => ({ ...e })), [
                { type: 'alive', evType: 'enter', key: 'c1', now: 1 },
                { type: 'stop', final: 0 },
            ]) //契約: 停止後不再排定(emit)與派發(deliver)clientEnter、clientChange; 尚未送達clientEnter者無須補發clientLeave
            assert.deepStrictEqual(ms, []) //契約: 使用端未收到任何事件
        }
        finally {
            srv.clearBroadcast()
        }
    })

    it('alive之leave回調內停止(已送達clientEnter者): clientLeave恰一次(停止之補發), 在線偵測之離線事件不重複派發', function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }) //在線逾時(固定10秒)為規格, 以假時鐘逐毫秒推進
        try {
            let { srv, tr, ms } = gen((e) => e.type === 'alive' && e.evType === 'leave')
            poll(srv, 'c1')
            advance(10100) //c1於約10秒後逾時, alive之leave回調內停止
            advance(10) //補發事件之1ms脫勾派發
            assert.strictEqual(tr.count({ type: 'stop' }), 1)
            assert.deepStrictEqual(ms, ['enter|c1', 'change|1', 'leave|c1', 'change|0']) //契約: 停止之補發為唯一之離線通知, 其後在線偵測之leave不再派發第二次
            assert.deepStrictEqual(tr.of({ type: 'deliver', final: true }).map((e) => e.name), ['clientLeave', 'clientChange']) //契約: 停止後只有補發事件之派發
            assert.deepStrictEqual(tr.of({ type: 'deliver', final: false, name: 'clientLeave' }), []) //契約: 停止後在線偵測之clientLeave被派發閘門丟棄
        }
        finally {
            mock.timers.reset()
        }
    })

    it('prune回調內停止: 修剪計時器已清除, 其後不再有prune或任何通知', function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
        try {
            let { srv, tr } = gen((e) => e.type === 'prune')
            poll(srv, 'c1')
            advance(1000) //第1次修剪, 回調內停止
            advance(3000)
            assert.strictEqual(tr.count({ type: 'prune' }), 1) //契約: 停止後不再修剪
            assert.strictEqual(tr.count({ type: 'stop' }), 1) //契約: 停止只通知一次
            let types = tr.events.map((e) => e.type)
            assert.ok(types.indexOf('prune') < types.indexOf('stop')) //契約: 停止於修剪之回調內, 故stop通知接於prune之後
            srv.clearBroadcast()
        }
        finally {
            mock.timers.reset()
        }
    })

})
