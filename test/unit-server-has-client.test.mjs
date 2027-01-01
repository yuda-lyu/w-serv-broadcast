import assert from 'assert/strict'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { startPoll, advance, flush, genRevoked } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc, hasClient):
//hasClient(clientId)回傳該clientId是否在線之布林, 判定與名額(opt.maxClients)之計數同一來源;
//輪詢放行後即為true(不待clientEnter之派發), 被拒絕者不為true, 離線與停止後為false; 不是有效clientId者為false, 不拋錯
//clientLeave送達時之值見unit-server-leave-queue


//made, 本檔建立之伺服端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//gen, 建構伺服端(診斷輸出交給不作用之函數, 免印未設驗證之提示)
let gen = (opt = {}) => {
    let srv = WServBroadcastServer(evem(), { funLog: () => {}, ...opt })
    made.push(srv)
    return srv
}


describe('server hasClient', function() {

    afterEach(function() {
        made.forEach((srv) => {
            srv.clearBroadcast()
        })
        made.length = 0
        mock.timers.reset()
    })

    it('輪詢放行後即為true(早於clientEnter之派發), 未輪詢過者為false', function() {
        let srv = gen()
        let nEnter = 0
        srv.on('clientEnter', () => {
            nEnter++
        })
        assert.equal(srv.hasClient('a'), false) //契約: 未在線
        startPoll(srv, { clientId: 'a', mark: '' })
        assert.equal(nEnter, 0, '前置: clientEnter應尚未派發')
        assert.equal(srv.hasClient('a'), true) //契約: 放行後即為在線
        assert.equal(srv.hasClient('b'), false) //契約: 他人不受影響
    })

    it('在線逾時而離線後為false, 重新輪詢後為true', async function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
        let tr = genTracer()
        let srv = gen({ onTrace: tr.onTrace })
        startPoll(srv, { clientId: 'a', mark: '' })
        for (let i = 0; i < 20000 && tr.count({ type: 'deliver', name: 'clientLeave' }) === 0; i++) { //上限只防懸置
            assert.equal(srv.hasClient('a'), srv.getClients().length === 1) //契約: 與在線資料一致
            advance(1)
            await flush()
        }
        assert.equal(srv.hasClient('a'), false) //契約: 離線後為false
        startPoll(srv, { clientId: 'a', mark: '' })
        assert.equal(srv.hasClient('a'), true) //契約: 重新進入
    })

    it('被拒絕之輪詢不使其為true: 未通過驗證, 與在線數已滿', async function() {
        let srv = gen({ maxClients: 1, verifyPolling: (input) => input.clientId !== 'bad' })
        srv.on('error', () => {}) //拒絕之通知不於本案驗證
        let denied = startPoll(srv, { clientId: 'bad', mark: '' })
        await flush()
        assert.deepEqual(denied, [{ reject: '[sys:polling] permission denied' }], '前置: 應未通過驗證')
        assert.equal(srv.hasClient('bad'), false) //契約: 未通過驗證者不為在線
        startPoll(srv, { clientId: 'a', mark: '' })
        await flush()
        let full = startPoll(srv, { clientId: 'b', mark: '' })
        await flush()
        assert.deepEqual(full, [{ reject: '[sys:polling] too many clients' }]) //契約: 名額之計數同一來源, a在線即占滿
        assert.equal(srv.hasClient('a'), true)
        assert.equal(srv.hasClient('b'), false) //契約: 滿額被拒者不為在線
    })

    it('不是有效clientId者為false, 不拋錯', function() {
        let srv = gen()
        startPoll(srv, { clientId: '1', mark: '' })
        startPoll(srv, { clientId: '__proto__', mark: '' })
        let vs = [undefined, null, 1, NaN, true, '', 'x'.repeat(129), {}, [], ['1'], Symbol('1'), () => {}, genRevoked(), 'constructor', 'toString']
        for (let [i, v] of vs.entries()) {
            assert.equal(srv.hasClient(v), false, `第${i + 1}項`) //契約: 恆為布林false(數字1與陣列['1']不轉為字串)
        }
        assert.equal(srv.hasClient(), false)
        assert.equal(srv.hasClient('1'), true) //對照: 有效且在線
        assert.equal(srv.hasClient('__proto__'), true) //契約: 任意合格字串皆可為clientId
    })

})
