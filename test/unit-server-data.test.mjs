import assert from 'assert/strict'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { pollRaw, genConnector, waitFor } from './tools/helpers.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc @returns與README〈What can be broadcast〉, 規則帳本R18-11、R18-12):
//C1 broadcast與getMessages無法複製資料(例如巢狀過深、屬性讀取即拋錯)時, 拋固定訊息之錯誤, 原因放於cause; 不進入任何佇列, 已在佇列者與其後之廣播不受影響;
//C2 停止後broadcast無作用, 不檢查資料;
//C3 輪詢取走與交給verifyPolling之輸入無法複製者, 照舊以error事件通知(err為原錯誤)並以固定訊息拒絕該次輪詢;
//C4 資料須能以JSON表示: undefined送達前端為null, 陣列之空洞不保留


let MSG = 'invalid data: must be a value that can be copied'

//made, 本檔建立之實體; 於afterEach一律停止(停止可重複呼叫)
let made = []

let gen = (opt = {}) => {
    let srv = WServBroadcastServer(evem(), { funLog: () => {}, ...opt })
    made.push(srv)
    return srv
}

//genDeep, 巢狀n層之物件(以迴圈建立)
let genDeep = (n) => {
    let r = {}
    let p = r
    for (let i = 0; i < n; i++) {
        p.n = {}
        p = p.n
    }
    return r
}

//countDeep, genDeep之層數(以迴圈計, 巢狀過深者不交給assert比對)
let countDeep = (r) => {
    let n = 0
    while (r.n !== undefined) {
        r = r.n
        n++
    }
    return n
}

//errOf, 執行fn所拋者, 未拋為undefined
let errOf = (fn) => {
    try {
        fn()
    }
    catch (err) {
        return err
    }
    return undefined
}

//findDeep, 由小到大找出複製失敗之層數; 門檻依執行環境之堆疊大小而異, 故不寫死
let findDeep = () => {
    let srv = gen()
    for (let n = 500; n <= 2048000; n *= 2) {
        if (errOf(() => srv.broadcast(genDeep(n))) !== undefined) {
            return n
        }
    }
    throw new Error('no failing depth found')
}

let isCopyErr = (err) => err instanceof Error && err.constructor === Error && err.message === MSG && Object.hasOwn(err, 'cause')

//genThrowGet, 屬性讀取即拋出v之物件
let genThrowGet = (v) => ({
    ok: 1,
    get bad() {
        throw v
    },
})


describe('server data', function() {

    afterEach(function() {
        made.forEach((v) => v.clearBroadcast())
        made.length = 0
    })

    it('巢狀過深之資料, broadcast拋固定訊息之錯誤且cause為原因; 已在佇列者與其後之廣播不受影響', async function() {
        let srv = gen()
        let { resolve: [{ data: { mark } }] } = await pollRaw(srv, { clientId: 'a', mark: '' })
        srv.broadcast('m1')
        let err = errOf(() => srv.broadcast(genDeep(findDeep())))
        assert.ok(isCopyErr(err), String(err).slice(0, 200)) //契約C1
        assert.ok(err.cause instanceof RangeError, String(err.cause).slice(0, 200)) //契約C1: 原因放於cause
        srv.broadcast('m2')
        assert.deepEqual(srv.getMessages(), { a: [{ mode: 'broadcast', data: 'm1' }, { mode: 'broadcast', data: 'm2' }] }) //契約C1: 不進入任何佇列
        let { resolve: res } = await pollRaw(srv, { clientId: 'a', mark })
        assert.equal(res[0].data.missed, false) //契約C1: 前端不因此判為遺失
        assert.deepEqual(res.slice(1).map((r) => r.data), ['m1', 'm2'])
    })

    it('屬性讀取即拋錯之資料, broadcast拋固定訊息之錯誤, cause為所拋之原值', async function() {
        let srv = gen()
        await pollRaw(srv, { clientId: 'a' })
        for (let v of [new Error('getter boom'), 'text', null, undefined]) {
            let err = errOf(() => srv.broadcast(genThrowGet(v)))
            assert.ok(isCopyErr(err), String(err)) //契約C1
            assert.ok(err.cause === v, String(v))
        }
        assert.deepEqual(srv.getMessages(), { a: [] }) //契約C1: 不進入任何佇列
    })

    it('getMessages無法複製時拋同一錯誤, 佇列不變', async function() {
        let srv = gen()
        await pollRaw(srv, { clientId: 'a' })
        let depth = findDeep() / 4 //須能廣播, 且複製所需之堆疊明顯多於拋錯所需者
        srv.broadcast(genDeep(depth))
        let atStack = (n, fn) => {
            return n === 0 ? fn() : atStack(n - 1, fn)
        }
        let err
        for (let n = 0; n <= 1000000 && err === undefined; n += 200) { //自較深之堆疊呼叫, 至其不足以複製為止
            err = errOf(() => atStack(n, srv.getMessages))
        }
        assert.ok(isCopyErr(err), String(err).slice(0, 200)) //契約C1
        assert.ok(err.cause instanceof RangeError)
        let msgs = srv.getMessages()
        assert.equal(countDeep(msgs.a[0].data), depth) //契約C1: 佇列不變
        let { resolve: res } = await pollRaw(srv, { clientId: 'a' })
        assert.equal(countDeep(res[0].data), depth)
    })

    it('停止後broadcast無作用, 給了無法複製之資料亦不拋錯', function() {
        let srv = gen()
        srv.clearBroadcast()
        assert.equal(srv.broadcast(genThrowGet(new Error('boom'))), undefined) //契約C2
    })

    it('驗證用之輸入無法複製者, 以固定訊息拒絕該次輪詢並發error事件, err為原錯誤', async function() {
        let srv = gen({ verifyPolling: () => true })
        let errs = []
        srv.on('error', (err) => errs.push(err))
        let boom = new Error('input boom')
        let input = genThrowGet(boom)
        input.clientId = 'a'
        assert.deepEqual(await pollRaw(srv, input), { reject: '[sys:polling] error' }) //契約C3
        assert.ok(await waitFor(() => errs.length === 1))
        assert.equal(errs[0].msg, '[sys:polling] error')
        assert.ok(errs[0].err === boom) //契約C3: 不改為broadcast之固定訊息
    })

    it('廣播undefined者前端收到null, 陣列之空洞不保留; 經序列化與同一行程內直接交付者皆同', async function() {
        let sparse = new Array(2)
        sparse[1] = 'x'
        for (let [name, conv] of [['經JSON', (v) => JSON.parse(JSON.stringify(v))], ['直接交付', (v) => v]]) {
            let srv = gen()
            let conn = genConnector((n, func, input) => new Promise((resolve, reject) => {
                srv.emit('execute', func, conv(input), { resolve: (v) => resolve(conv(v)), reject })
            }))
            let cli = WServBroadcastClient(conn, { timePolling: 20 })
            made.push(cli)
            let got = []
            cli.on('broadcast', (data) => got.push(data))
            assert.ok(await waitFor(() => srv.getClients().length === 1), name)
            srv.broadcast(undefined)
            srv.broadcast()
            srv.broadcast(sparse)
            assert.ok(await waitFor(() => got.length === 3), name)
            assert.deepEqual(got.slice(0, 2), [null, null], name) //契約C4
            assert.deepEqual([Object.keys(got[2]), got[2][1]], [['0', '1'], 'x'], name) //契約C4: 空洞成為一般元素
            assert.ok(got[2][0] === (name === '經JSON' ? null : undefined), name)
            cli.clearBroadcast()
            srv.clearBroadcast()
        }
    })

})
