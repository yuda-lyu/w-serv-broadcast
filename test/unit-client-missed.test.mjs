import assert from 'assert/strict'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { genConnector, recordClient, waitFor } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約(WServBroadcastClient之JSDoc, missed事件):
//C1 每輪輪詢之輸入帶mark, 為最近一次由伺服端告知之記號, 尚未告知者為空字串; 輪詢失敗不改變所知之記號;
//C2 回應內{ mode: 'mark', data: { mark, missed } }之missed為true者發出missed事件(不帶參數), 每次回覆至多一次;
//C3 同一次回覆之派發次序為openOnce、open、missed、broadcast;
//C4 data.mark不是非空字串者略過該則: 不改變所知之記號、不發出missed;
//C5 clearBroadcast後不發出(含停止前已排定、停止時在途之輪詢結果);
//C6 伺服端為不支援記號之舊版(回應不含該則)時不發出missed, 其餘照常; 已連線後伺服端換為支援記號者, 首次得知記號時發出一次


//made, 本檔建立之前端實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

//gen, 建構前端; replies為各輪之回應(依序, 函數者以輸入呼叫之, 用盡後恆回空陣列), 回傳各輪之輸入、事件紀錄與觀察回調紀錄
let gen = (replies, opt = {}) => {
    let inputs = []
    let tr = genTracer()
    let conn = genConnector((n, func, input) => {
        inputs.push(input)
        let r = n <= replies.length ? replies[n - 1] : []
        return typeof r === 'function' ? r(input) : Promise.resolve(r)
    })
    conn.clientId = 'cid-1'
    let onTrace = (e) => {
        tr.onTrace(e)
        if (opt.onTrace) {
            opt.onTrace(e)
        }
    }
    let cli = WServBroadcastClient(conn, { timePolling: 5, ...opt, onTrace })
    made.push(cli)
    return { cli, inputs, tr, rec: recordClient(cli) }
}

//tell, 告知記號之形狀
let tell = (mark, missed) => ({ mode: 'mark', data: { mark, missed } })

//msg, 廣播訊息於回應內之形狀
let msg = (data) => ({ mode: 'broadcast', data })


describe('client missed', function() {

    afterEach(function() {
        made.forEach((cli) => {
            cli.clearBroadcast()
        })
        made.length = 0
    })

    it('各輪帶最近一次告知之記號, 尚未告知者為空字串; 輪詢失敗不改變所知之記號', async function() {
        let { inputs, tr } = gen([
            [],
            [tell('m1', false)],
            [],
            () => Promise.reject('down'),
            'bad response',
            [tell('m2', true), msg('v')],
        ])
        await tr.wait({ type: 'request' }, 7)
        assert.deepEqual(inputs.slice(0, 7), ['', '', 'm1', 'm1', 'm1', 'm1', 'm2'].map((mark) => ({ clientId: 'cid-1', mark }))) //契約C1
    })

    it('已連線而至今才首次得知記號者(伺服端已換為支援記號者)發出一次missed, 其後不再因此發出', async function() {
        let { rec, tr } = gen([
            [msg('v1')], //已連線而未告知記號
            [msg('v2')],
            [tell('m1', false), msg('v3')], //首次告知: 前端未曾帶記號, 伺服端無從判為遺失
            [tell('m2', false), msg('last')],
        ])
        await tr.wait({ type: 'deliver', name: 'broadcast' }, 4)
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'broadcast', 'broadcast', 'missed', 'broadcast', 'broadcast']) //契約C6、C3
    })

    it('missed為true者發出一次missed且不帶參數, 次序為openOnce、open、missed、broadcast; 為false者不發出', async function() {
        let { rec, tr } = gen([
            [tell('m1', true), msg('v1'), msg('v2')],
            [tell('m2', false), msg('v3')],
            [tell('m3', true)],
            [msg('last')],
        ])
        await tr.wait({ type: 'deliver', name: 'broadcast' }, 4)
        assert.deepEqual(rec.list, [
            { ev: 'openOnce', args: [] },
            { ev: 'open', args: [] },
            { ev: 'missed', args: [] }, //契約C2: 不帶參數; 契約C3: 先於同一次回覆之broadcast
            { ev: 'broadcast', args: ['v1'] },
            { ev: 'broadcast', args: ['v2'] },
            { ev: 'broadcast', args: ['v3'] }, //契約C2: missed為false者不發出
            { ev: 'missed', args: [] }, //契約C2: 已連線而無訊息者亦發出, 不伴隨open
            { ev: 'broadcast', args: ['last'] },
        ])
    })

    it('失敗後恢復且判為遺失者, 依序發出open與missed', async function() {
        let { rec, tr } = gen([
            [tell('m1', false)],
            () => Promise.reject('down'),
            [tell('m2', true), msg('v1')],
        ])
        await tr.wait({ type: 'deliver', name: 'broadcast' })
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'error', 'open', 'missed', 'broadcast']) //契約C3
    })

    it('data.mark不是非空字串者略過該則: 不改變所知之記號、不發出missed; missed非嚴格true者不發出而記號照常記下', async function() {
        let bads = [undefined, null, 1, true, {}, ['x'], '']
        let replies = [
            [tell('m1', false)],
            ...bads.map((v) => [tell(v, true)]),
            [{ mode: 'mark' }],
            [{ mode: 'mark', data: null }],
            [{ mode: 'mark', data: 'm9' }],
            [{ mode: 'mark', missed: true, data: {} }],
        ]
        let n = replies.length
        let odds = [1, 'true', {}, undefined]
        replies.push(...odds.map((v, i) => [tell(`odd-${i}`, v)]), [msg('last')])
        let { rec, inputs, tr } = gen(replies)
        await tr.wait({ type: 'deliver', name: 'broadcast' })
        assert.deepEqual(inputs.slice(1, n + 1).map((v) => v.mark), Array.from({ length: n }, () => 'm1')) //契約C4: 不改變所知之記號
        assert.deepEqual(inputs.slice(n + 1, n + 1 + odds.length).map((v) => v.mark), odds.map((v, i) => `odd-${i}`)) //契約C1
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'broadcast']) //契約C4: 不發出missed, 亦不視為輪詢失敗
    })

    it('missed之監聽器拋錯不影響記號與其後之廣播', async function() {
        let { cli, rec, inputs, tr } = gen([
            [tell('m1', true), msg('v1')],
            [msg('v2')],
        ])
        cli.on('missed', () => {
            throw new Error('listener boom')
        })
        await tr.wait({ type: 'deliver', name: 'broadcast' }, 2)
        assert.equal(inputs[1].mark, 'm1') //契約C1: 記號於派發之前即記下
        assert.deepEqual(rec.of('broadcast'), ['v1', 'v2']) //契約: 監聽器之同步拋錯不影響輪詢
        assert.deepEqual(rec.of('error').map((e) => e.msg), ['listener of event[missed] error']) //契約: 改以error事件通知
    })

    it('停止後不發出missed: 停止前已排定者, 與停止時在途之輪詢結果', async function() {
        //(1) missed已排定(觀察回調之emit)而尚未派發時停止
        let hit = 0
        let a = null
        a = gen([[tell('m1', true)]], {
            onTrace: (e) => {
                if (e.type === 'emit' && e.name === 'missed') {
                    hit++
                    a.cli.clearBroadcast()
                }
            },
        })
        await a.tr.wait({ type: 'stop' })
        //(2) 輪詢在途時停止, 其後才回應
        let release = null
        let b = gen([() => new Promise((resolve) => {
            release = () => resolve([tell('m1', true), msg('v')])
        })])
        await b.tr.wait({ type: 'request' })
        b.cli.clearBroadcast()
        release()
        //屏障: 停止後才起之對照前端已收到同形之回應並派發完畢
        let c = gen([[tell('m1', true), msg('v')]])
        await c.tr.wait({ type: 'deliver', name: 'broadcast' })
        assert.equal(c.rec.count('missed'), 1, '對照: 未停止者應發出')
        assert.equal(hit, 1, '前置: 應於missed排定時停止')
        assert.equal(a.rec.count('missed'), 0) //契約C5
        assert.deepEqual(b.rec.seq(), []) //契約C5
    })

    it('伺服端不告知記號(舊版)時, 不發出missed而廣播照常, 各輪之記號恆為空字串', async function() {
        let { rec, inputs, tr } = gen([
            [],
            [msg('v1')],
            () => Promise.reject('down'),
            [msg('v2'), msg('v3')],
        ])
        await tr.wait({ type: 'deliver', name: 'broadcast' }, 3)
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'broadcast', 'error', 'open', 'broadcast', 'broadcast']) //契約C6
        assert.ok(inputs.every((v) => v.mark === ''), JSON.stringify(inputs)) //契約C1
    })

    it('觀察回調之result, msgs不計告知記號之該則', async function() {
        let { tr } = gen([
            [tell('m1', false)],
            [tell('m2', true), msg('v1'), msg('v2')],
            [],
        ])
        await tr.wait({ type: 'result' }, 3)
        assert.deepEqual(tr.of({ type: 'result' }).slice(0, 3).map((e) => [e.reason, e.msgs]), [['ok', 0], ['ok', 2], ['ok', 0]]) //契約(opt.onTrace): 告知記號之該則不計
    })

    it('帶opt.getToken者同樣帶記號並發出missed', async function() {
        let { rec, inputs, tr } = gen([
            [tell('m1', false)],
            [tell('m2', true), msg('v1')],
        ], { getToken: () => 'tok-1' })
        await tr.wait({ type: 'request' }, 3)
        assert.deepEqual(inputs.slice(0, 3), ['', 'm1', 'm2'].map((mark) => ({ clientId: 'cid-1', mark, __sysToken__: 'tok-1' }))) //契約C1
        assert.ok(await waitFor(() => rec.count('broadcast') === 1))
        assert.deepEqual(rec.seq(), ['openOnce', 'open', 'missed', 'broadcast']) //契約C3
    })

})
