import assert from 'assert/strict'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { genConnector, recordClient, advance, flush } from './tools/helpers.mjs'
import './tools/monoFollowDate.mjs'


//本檔以記憶體內之通道連接本套件之兩端, 以假時鐘驗證「廣播可能遺失」由前端之missed事件得知, 對應之契約(兩端JSDoc與README):
//L1 前端逾伺服端之在線逾時才恢復輪詢、伺服端已重建、伺服端之回覆於途中遺失者, 恢復後發出missed恰一次, 其後之廣播照收;
//L2 告知之回覆亦遺失時, 其後之輪次再告知, 仍發出missed恰一次;
//L3 首次連線之回覆遺失者不發出missed(尚無所知之記號), 前端其後才發出openOnce, 由使用端於openOnce取得完整狀態涵蓋;
//L4 通訊物件自行重試而成功者, open不再發出, 只有missed;
//L5 新前端連不支援記號之舊伺服端、不帶記號之舊前端連新伺服端, 皆照常收廣播而無missed; 已連線之新前端, 其伺服端由舊換新者發出missed恰一次
//經真HTTP者見api-broadcast-missed


//made, 本檔建立之兩端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//clone, 模擬經傳輸之序列化
let clone = (v) => JSON.parse(JSON.stringify(v))

//genServer, 建構伺服端(診斷輸出交給不作用之函數, 免印未設驗證之提示)
let genServer = () => {
    let srv = WServBroadcastServer(evem(), { funLog: () => {} })
    made.push(srv)
    return srv
}

//call, 對伺服端送出一次輪詢, 回傳其回覆之promise
let call = (srv, input) => new Promise((resolve, reject) => {
    srv.emit('execute', '[sys:polling]', clone(input), { resolve: (v) => resolve(clone(v)), reject })
})

//genLink, 連接之前端; link.srv為目前之伺服端(可換新), link.drop為其後將遺失之回覆數, link.retry為遺失時通訊物件是否自行以同一輸入重試(false者該輪失敗), link.hold為true時請求不送達且該輪失敗
//link.toServer與link.toClient可改寫兩方向之內容(供模擬舊版)
let genLink = (srv, clientId = 'cid-1') => {
    let link = { srv, drop: 0, retry: true, hold: false, nDrop: 0, inputs: [], toServer: (v) => v, toClient: (v) => v }
    let send = async (input) => {
        if (link.hold) {
            throw new Error('network down')
        }
        let res = await call(link.srv, link.toServer(input))
        if (link.drop > 0) {
            link.drop--
            link.nDrop++
            if (!link.retry) {
                throw new Error('response lost')
            }
            return send(input)
        }
        return link.toClient(res)
    }
    let conn = genConnector((n, func, input) => {
        link.inputs.push(input)
        return send(input)
    })
    conn.clientId = clientId
    let cli = WServBroadcastClient(conn, { timePolling: 1000 })
    made.push(cli)
    link.cli = cli
    link.rec = recordClient(cli)
    return link
}

//step, 以假時鐘逐毫秒推進ms毫秒, 每毫秒後排空微任務
let step = async (ms) => {
    for (let i = 0; i < ms; i++) {
        advance(1)
        await flush()
    }
}


describe('missed (link)', function() {

    beforeEach(function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
    })

    afterEach(function() {
        made.forEach((v) => {
            v.clearBroadcast()
        })
        made.length = 0
        mock.timers.reset()
    })

    it('持續連線而無遺失者, 不論有無廣播皆不發出missed', async function() {
        let srv = genServer()
        let link = genLink(srv)
        for (let i = 0; i < 15; i++) {
            await step(1000)
            if (i % 3 === 0) {
                srv.broadcast(i)
                srv.broadcast(`s${i}`)
            }
        }
        assert.deepEqual(link.rec.of('broadcast'), [0, 's0', 3, 's3', 6, 's6', 9, 's9', 12, 's12'], '前置: 廣播皆應送達')
        assert.equal(link.rec.count('missed'), 0) //契約L1: 沒有遺失者不發出
        assert.equal(link.rec.count('open'), 1)
    })

    it('逾在線逾時才恢復輪詢者, 發出open與missed各一次, 其後之廣播照收', async function() {
        let srv = genServer()
        let link = genLink(srv)
        await step(1100)
        srv.broadcast('m1')
        await step(1000)
        link.hold = true
        await step(500)
        srv.broadcast('m2') //離線前之廣播, 因離線而丟棄
        await step(12000)
        assert.equal(srv.hasClient('cid-1'), false, '前置: 應已離線')
        srv.broadcast('m3')
        link.hold = false
        let n = link.rec.list.length
        await step(1100)
        assert.deepEqual(link.rec.seq().slice(n), ['open', 'missed']) //契約L1: 前端得知期間之廣播可能已遺失
        srv.broadcast('m4')
        await step(3000)
        assert.deepEqual(link.rec.of('broadcast'), ['m1', 'm4']) //契約L1: 其後之廣播照收; 傳遞為至多一次, 不補送
        assert.equal(link.rec.count('missed'), 1) //契約L1: 恰一次
    })

    it('未達在線逾時之短暫中斷不遺失廣播, 不發出missed', async function() {
        let srv = genServer()
        let link = genLink(srv)
        await step(1100)
        link.hold = true
        await step(500)
        srv.broadcast('m1')
        await step(5000)
        link.hold = false
        await step(1100)
        assert.deepEqual(link.rec.of('broadcast'), ['m1']) //契約: 在線逾時之前恢復者, 佇列仍在
        assert.equal(link.rec.count('open'), 2)
        assert.equal(link.rec.count('missed'), 0) //契約L1: 請求未送達者沒有遺失
    })

    it('伺服端重建後, 兩個前端各發出missed恰一次, 其後之廣播照收', async function() {
        let srv1 = genServer()
        let links = [genLink(srv1, 'cid-a'), genLink(srv1, 'cid-b')]
        await step(1100)
        srv1.clearBroadcast()
        let srv2 = genServer()
        links.forEach((link) => {
            link.srv = srv2
        })
        await step(1100)
        srv2.broadcast('m1')
        await step(3000)
        for (let link of links) {
            assert.deepEqual(link.rec.seq(), ['openOnce', 'open', 'missed', 'broadcast']) //契約L1、L4: 期間無任何一輪失敗, open不再發出
        }
    })

    it('回覆遺失者(含告知之回覆亦遺失), 發出missed恰一次, 其後之廣播照收', async function() {
        for (let retry of [true, false]) {
            for (let drop of [1, 2, 3]) {
                let tag = `retry=${retry}, drop=${drop}`
                let srv = genServer()
                let link = genLink(srv)
                await step(1100)
                srv.broadcast('m1')
                await step(1000)
                srv.broadcast('m2')
                link.retry = retry
                link.drop = drop
                await step(4000)
                srv.broadcast('m3')
                await step(3000)
                assert.equal(link.nDrop, drop, `${tag}: 前置: 應已遺失指定之回覆數`)
                assert.deepEqual(link.rec.of('broadcast'), ['m1', 'm3'], tag) //契約L1: 遺失之廣播不補送, 其後照收
                assert.equal(link.rec.count('missed'), 1, tag) //契約L1、L2
                assert.equal(link.rec.count('open'), retry ? 1 : 2, tag) //契約L4: 自行重試而成功者open不再發出
                link.cli.clearBroadcast()
            }
        }
    })

    it('連續遺失之回覆皆含廣播者, 不論遺失幾次皆發出missed恰一次', async function() {
        for (let drop of [2, 3, 4, 5]) {
            let srv = genServer()
            let link = genLink(srv)
            await step(1100)
            link.retry = false
            link.drop = drop
            for (let i = 0; i < drop; i++) {
                srv.broadcast(`x${i}`) //每輪各取走一批而回覆遺失
                await step(1000)
            }
            assert.equal(link.nDrop, drop, `drop=${drop}: 前置: 應已遺失指定之回覆數`)
            srv.broadcast('last')
            await step(2000)
            assert.deepEqual(link.rec.of('broadcast'), ['last'], `drop=${drop}: 前置: 其前之廣播應全數遺失`)
            assert.equal(link.rec.count('missed'), 1, `drop=${drop}`) //契約L1、L2: 記號不因取走次數而重複
            link.cli.clearBroadcast()
        }
    })

    it('沒有取走訊息之回覆遺失者沒有遺失廣播, 不發出missed', async function() {
        let srv = genServer()
        let link = genLink(srv)
        await step(1100)
        link.drop = 1
        await step(1000)
        assert.equal(link.nDrop, 1, '前置: 應已遺失一次回覆')
        srv.broadcast('m1')
        await step(2000)
        assert.deepEqual(link.rec.seq(), ['openOnce', 'open', 'broadcast']) //契約L1: 記號於取走訊息時才變更
    })

    it('首次連線之回覆遺失者不發出missed, 其openOnce晚於遺失之廣播', async function() {
        let srv = genServer()
        let link = genLink(srv)
        link.drop = 2
        link.retry = false
        await step(100) //首輪: 佇列已建立, 回覆遺失
        srv.broadcast('m1')
        await step(1000) //第2輪: 取走m1, 回覆遺失
        assert.equal(link.nDrop, 2, '前置: 應已遺失二次回覆')
        assert.equal(link.rec.count('openOnce'), 0) //契約L3: 尚未連線
        await step(1000)
        srv.broadcast('m2')
        await step(1000)
        assert.deepEqual(link.rec.seq(), ['error', 'error', 'openOnce', 'open', 'broadcast']) //契約L3
        assert.deepEqual(link.rec.of('broadcast'), ['m2'])
    })

    it('不支援記號之舊伺服端與不帶記號之舊前端, 皆照常收廣播而無missed', async function() {
        let olds = {
            '舊伺服端(忽略輸入之記號, 回覆只含訊息)': (link) => {
                link.toClient = (res) => res.filter((r) => r.mode === 'broadcast')
            },
            '舊前端(輸入不帶記號)': (link) => {
                link.toServer = ({ mark, ...input }) => input
            },
        }
        for (let [name, set] of Object.entries(olds)) {
            let srv = genServer()
            let link = genLink(srv)
            set(link)
            await step(1100)
            srv.broadcast('m1')
            await step(1000)
            srv.broadcast('m2')
            link.drop = 1 //遺失而無從得知(同不支援記號時之既有行為)
            await step(1000)
            srv.broadcast('m3')
            await step(1000)
            assert.equal(link.nDrop, 1, name)
            assert.deepEqual(link.rec.seq(), ['openOnce', 'open', 'broadcast', 'broadcast'], name) //契約L5: 沒有missed, 亦不視為輪詢失敗
            assert.deepEqual(link.rec.of('broadcast'), ['m1', 'm3'], name) //契約L5: 照常收廣播
        }
    })

    it('已連線之前端, 其伺服端由不支援記號者換為支援者時, 發出missed恰一次, 其後之廣播照收', async function() {
        let srv1 = genServer()
        let link = genLink(srv1)
        link.toClient = (res) => res.filter((r) => r.mode === 'broadcast') //舊伺服端
        await step(1100)
        srv1.broadcast('m1')
        await step(1000)
        srv1.broadcast('m2') //尚未取走, 隨伺服端重啟而遺失
        srv1.clearBroadcast()
        link.srv = genServer()
        link.toClient = (res) => res
        await step(1000)
        link.srv.broadcast('m3')
        await step(3000)
        assert.deepEqual(link.rec.seq(), ['openOnce', 'open', 'broadcast', 'missed', 'broadcast']) //契約L5
        assert.deepEqual(link.rec.of('broadcast'), ['m1', 'm3']) //契約L5: 其後照收
    })

})
