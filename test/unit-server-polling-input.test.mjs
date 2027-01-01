import assert from 'assert'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { delay, waitFor, captureConsole, recordServer, pollRaw, advance, startPoll, flush, withCountGetter } from './tools/helpers.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc): 輪詢之clientId須為長度1至128之字串, 內容不限(含__proto__、constructor、a.length、a[0]者皆為一般識別), 回覆一律為陣列;
//clientId不合者拒絕該次輪詢, 不發事件、不建立在線身分; getMessages回傳一般物件; broadcast以呼叫當下之值(複製)廣播;
//clientEnter、clientLeave(在線逾時與停止補發)、getClients之data恆為{ clientId }, 輸入之其他欄位不留存、原輸入物件不被改動;
//本套件只處理[sys:polling], 其他函數名之execute不回應(須由應用端註冊監聽回應)


//made, 本檔建立之伺服端實體; 於afterEach一律停止(停止可重複呼叫), 使斷言失敗時不殘留計時器而撐住行程
let made = []

//gen, 建構伺服端並登記
let gen = (opt) => {
    let srv = WServBroadcastServer(evem(), opt)
    made.push(srv)
    return srv
}


//dataOf, 輪詢結果之各則訊息之data
let dataOf = (r) => {
    assert.ok(Array.isArray(r.resolve), `回覆應為陣列, 實得: ${JSON.stringify(r)}`) //契約: 回覆一律為陣列
    return r.resolve.map((v) => v.data)
}


describe('server polling input', function() {

    afterEach(function() {
        made.forEach((srv) => {
            srv.clearBroadcast()
        })
        made.length = 0
    })

    it('特殊字串之clientId輪詢後得陣列, 且不影響其他客戶端之廣播', async function() {
        let srv = gen()
        let ids = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'a.length', 'a[0]', 'a.b']
        await pollRaw(srv, { clientId: 'a' })
        await pollRaw(srv, { clientId: 'b' })
        srv.broadcast('m0')
        for (let id of ids) {
            let r = await pollRaw(srv, { clientId: id })
            assert.deepStrictEqual(dataOf(r), [], `${id}: 首輪得空陣列`) //契約: 任意字串皆為一般識別, 回覆一律為陣列
        }
        srv.broadcast('m1')
        assert.deepStrictEqual(dataOf(await pollRaw(srv, { clientId: 'a' })), ['m0', 'm1']) //契約: 不影響其他客戶端之廣播
        assert.deepStrictEqual(dataOf(await pollRaw(srv, { clientId: 'b' })), ['m0', 'm1']) //契約: 不影響其他客戶端之廣播
        for (let id of ids) {
            assert.deepStrictEqual(dataOf(await pollRaw(srv, { clientId: id })), ['m1'], `${id}: 收到其後之廣播`) //契約: 任意字串皆為一般識別
        }
        srv.clearBroadcast()
    })

    it('輸入另帶其他欄位(大字串、巢狀物件、循環參照)時, 四處之data皆恰為{ clientId }, 原輸入物件不被改動', async function() {
        for (let withHook of [false, true]) {
            let tag = withHook ? '有鉤子' : '無鉤子'
            mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }) //在線逾時(固定10秒)以假時鐘推進
            let srv = gen({ funLog: () => {}, verifyPolling: withHook ? () => true : null })
            try {
                let datas = []
                srv.on('clientEnter', (clientId, data) => {
                    datas.push(['enter', clientId, data])
                })
                srv.on('clientLeave', (clientId, data) => {
                    datas.push(['leave', clientId, data])
                })
                let genInput = (clientId) => {
                    let input = { clientId, big: 'x'.repeat(100000), nested: { v: [1, 2] } }
                    input.self = input
                    return input
                }
                let inputA = genInput('a')
                let outs = startPoll(srv, inputA)
                await flush()
                assert.deepStrictEqual(outs, [{ resolve: [] }], tag)
                advance(5)
                assert.deepStrictEqual(srv.getClients(), [{ key: 'a', data: { clientId: 'a' } }], tag) //契約: getClients之data恆為{ clientId }
                advance(10100)
                assert.deepStrictEqual(datas, [['enter', 'a', { clientId: 'a' }], ['leave', 'a', { clientId: 'a' }]], tag) //契約: clientEnter與在線逾時之clientLeave
                startPoll(srv, genInput('b'))
                await flush()
                advance(5)
                srv.clearBroadcast()
                advance(5)
                assert.deepStrictEqual(datas.slice(2), [['enter', 'b', { clientId: 'b' }], ['leave', 'b', { clientId: 'b' }]], tag) //契約: 停止補發之clientLeave
                assert.deepStrictEqual(inputA, genInput('a'), tag) //契約: 不改動呼叫端傳入之原物件
            }
            finally {
                srv.clearBroadcast()
                mock.timers.reset()
            }
        }
    })

    it('監聽器改動其收到之data, 不影響在線資料與其後之clientLeave', async function() {
        let srv = gen()
        let entered = 0
        let leaves = []
        srv.on('clientEnter', (clientId, data) => {
            entered++
            data.clientId = 'changed'
            data.extra = 1
        })
        srv.on('clientLeave', (clientId, data) => {
            leaves.push([clientId, data])
        })
        await pollRaw(srv, { clientId: 'a' })
        assert.ok(await waitFor(() => entered >= 1)) //前提: 已送達; 事件經兩層計時器才送達, 事件迴圈停頓時固定等待可能先到期, 故等條件成立
        assert.strict.equal(entered, 1)
        assert.deepStrictEqual(srv.getClients(), [{ key: 'a', data: { clientId: 'a' } }]) //契約: data恆為{ clientId }
        srv.clearBroadcast()
        assert.ok(await waitFor(() => leaves.length >= 1))
        assert.deepStrictEqual(leaves, [['a', { clientId: 'a' }]]) //契約: data恆為{ clientId }
    })

    it('clientId長度128者有效, 129者拒絕: 不呼叫鉤子、不發事件、不建立狀態', async function() {
        for (let withHook of [false, true]) {
            let tag = withHook ? '有鉤子' : '無鉤子'
            let nHook = 0
            let hook = () => {
                nHook++
                return true
            }
            let srv = gen({ verifyPolling: withHook ? hook : null })
            let ms = recordServer(srv)
            let errs = []
            srv.on('error', (err) => {
                errs.push(err)
            })
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'x'.repeat(129) }), { reject: '[sys:polling] invalid clientId' }, tag) //契約: 長度上限128
            await delay(20)
            assert.deepStrictEqual([nHook, ms, errs, srv.getClients(), srv.getMessages()], [0, [], [], [], {}], tag) //契約: 不合者只拒絕
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'x'.repeat(128) }), { resolve: [] }, tag) //契約: 等於上限者有效
            assert.strict.equal(nHook, withHook ? 1 : 0, tag)
            srv.clearBroadcast()
        }
    })

    it('clientId之長度以字串之length計(UTF-16碼元, 非位元組數亦非可見字數): 128個中文字或64個表情符號者有效, 各多1個者拒絕', async function() {
        let srv = gen({ funLog: () => {} })
        for (let [ch, n] of [['甲', 128], ['🚀', 64]]) { //表情符號1個為2個碼元
            assert.deepStrictEqual(await pollRaw(srv, { clientId: ch.repeat(n) }), { resolve: [] }) //契約: 長度1至128個碼元之字串, 不限字元種類
            assert.deepStrictEqual(await pollRaw(srv, { clientId: ch.repeat(n + 1) }), { reject: '[sys:polling] invalid clientId' }) //契約: 長度上限128個碼元
        }
    })

    it('未提供verifyPolling時只讀取clientId、token與記號各一次, 不讀取其他欄位', async function() {
        let { opt: input, reads } = withCountGetter({ clientId: 'a', __sysToken__: 'tok-1', mark: null, big: 'x' })
        let srv = gen({ funLog: () => {} })
        assert.deepStrictEqual(await pollRaw(srv, input), { resolve: [] })
        assert.deepStrictEqual(reads, { clientId: 1, __sysToken__: 1, mark: 1, big: 0 }) //契約: 未提供者不複製輸入, 其他欄位不留存
    })

    it('clientId不是非空字串時拒絕該次輪詢, 不發事件、不建立在線身分、不印log', async function() {
        let srv = gen()
        let ms = recordServer(srv)
        let errs = []
        srv.on('error', (err) => {
            errs.push(err)
        })
        let inputs = [{}, { clientId: '' }, null, { clientId: 123 }, { clientId: { x: 1 } }, { clientId: ['a', 0] }, { clientId: null }]
        let logs = await captureConsole(async () => {
            for (let input of inputs) {
                let r = await pollRaw(srv, input)
                assert.deepStrictEqual(r, { reject: '[sys:polling] invalid clientId' }, JSON.stringify(input)) //契約: clientId不是非空字串者拒絕該次輪詢
            }
            await delay(50)
        }, 'log')
        assert.deepStrictEqual(srv.getClients(), []) //契約: 不建立在線身分
        assert.deepStrictEqual(ms, []) //契約: 不發事件
        assert.deepStrictEqual(errs, []) //契約: 不發事件
        assert.deepStrictEqual(logs, []) //契約: 不交給在線偵測(不印trigger need key)
        srv.clearBroadcast()
    })

    it('getMessages回傳一般物件, 特殊字串之clientId為其自有屬性', async function() {
        let srv = gen()
        await pollRaw(srv, { clientId: '__proto__' })
        await pollRaw(srv, { clientId: 'a' })
        srv.broadcast('x')
        let m = srv.getMessages()
        assert.strict.equal(Object.getPrototypeOf(m), Object.prototype) //契約: getMessages回傳一般物件
        assert.ok(Object.hasOwn(m, '__proto__')) //契約: 任意字串皆為一般識別
        assert.deepStrictEqual(Object.keys(m).sort(), ['__proto__', 'a']) //契約: 每個在線客戶端一個佇列
        assert.deepStrictEqual(m.a, [{ mode: 'broadcast', data: 'x' }]) //契約: 佇列內容為廣播訊息
        srv.clearBroadcast()
    })

    it('broadcast以呼叫當下之值廣播, 其後改動data不影響尚未取走之訊息', async function() {
        let srv = gen()
        await pollRaw(srv, { clientId: 'a' })
        let o = { x: 1 }
        srv.broadcast(o)
        o.x = 2
        assert.deepStrictEqual(dataOf(await pollRaw(srv, { clientId: 'a' })), [{ x: 1 }]) //契約: broadcast以呼叫當下之值(複製)廣播
        srv.clearBroadcast()
    })

    it('輪詢取得之訊息為副本: 改動它不影響其他客戶端尚未取走者與getMessages', async function() {
        for (let verifyPolling of [undefined, () => true]) {
            let srv = gen({ verifyPolling, funLog: () => {} })
            let ids = ['a', 'b', 'c']
            for (let clientId of ids) {
                await pollRaw(srv, { clientId })
            }
            let u8a = new Uint8Array([1, 2, 3])
            let loop = { name: 'loop' }
            loop.self = loop
            let datas = [{ count: 1, list: [{ x: 1 }] }, [1, 2], 'text', null, loop]
            datas.forEach((data) => srv.broadcast(data))
            srv.broadcast(u8a) //位元組值置於末則, 另以文字比較
            let msgs = datas.map((data) => ({ mode: 'broadcast', data }))
            let check = (res, name) => {
                assert.deepStrictEqual(res.slice(0, -1), msgs, name) //契約: 內容為廣播當下之值, 不因先取走者改動其所得而改變
                let b = res[res.length - 1].data
                assert.strict.equal(`${b.constructor.name}|${b.join()}`, 'Uint8Array|1,2,3', name)
            }
            for (let clientId of ids) {
                let { resolve: res } = await pollRaw(srv, { clientId })
                check(res, clientId)
                assert.ok(res[4].data.self === res[4].data && res[4].data !== loop) //契約: 循環參照保留於副本內
                //改動取得之訊息
                res[0].mode = 'changed'
                res[0].data.count = 999
                res[0].data.list[0].x = 999
                res[1].data.push(3)
                res[4].data.name = 'changed'
                res[5].data.fill(9)
                res.length = 0
                let rest = srv.getMessages()
                for (let id of ids.slice(ids.indexOf(clientId) + 1)) {
                    check(rest[id], `${clientId}取走後之${id}`) //契約: 尚未取走者之佇列不受影響
                }
            }
            assert.deepStrictEqual([datas[0], datas[1], u8a.join(), loop.name], [{ count: 1, list: [{ x: 1 }] }, [1, 2], '1,2,3', 'loop']) //契約: 廣播時之原物件不受影響
        }
    })

    it('無法複製之值(Error、函數)為原物件, 位元組值各自獨立, 於廣播、取走、getMessages與交給驗證鉤子者皆同', async function() {
        let inputs = []
        let srv = gen({
            verifyPolling: (input) => {
                inputs.push(input)
                return true
            },
            funLog: () => {},
        })
        for (let clientId of ['a', 'b']) {
            await pollRaw(srv, { clientId })
        }
        let err = new Error('boom')
        let fun = () => 'v'
        let pool = Buffer.from([0, 1, 2, 3, 4])
        let part = pool.subarray(1, 4) //只指向緩衝區之一段
        for (let data of [err, { err }, fun, part]) {
            srv.broadcast(data)
        }
        pool.fill(7) //廣播後改動原記憶體
        let check = (res, name) => {
            assert.ok(res[0].data === err, `${name}: 最外層之Error`) //契約: 無法複製者為原物件, 不得變成空物件
            assert.ok(res[1].data.err === err, `${name}: 內層之Error`)
            assert.ok(res[2].data === fun, `${name}: 函數`)
            assert.strict.equal(`${Buffer.isBuffer(res[3].data)}|${res[3].data.join()}`, 'true|1,2,3', name) //契約: 位元組值為廣播當下之內容
        }
        check(srv.getMessages().a, 'getMessages')
        srv.getMessages().a[3].data.fill(9)
        let { resolve: ra } = await pollRaw(srv, { clientId: 'a' })
        check(ra, 'a')
        ra[3].data.fill(9)
        let raw = new Uint8Array([5, 6])
        inputs.length = 0
        let { resolve: rb } = await pollRaw(srv, { clientId: 'b', raw, err })
        check(rb, 'b') //契約: 改動先取走者或getMessages所得, 不影響尚未取走者
        assert.ok(inputs[0].err === err)
        inputs[0].raw.fill(0)
        assert.strict.equal(raw.join(), '5,6') //契約: 交給鉤子者為複本, 改動它不影響原輸入
        srv.clearBroadcast()
    })

    it('本套件只處理[sys:polling], 其他函數名之execute不回應', async function() {
        let srv = gen()
        let r = await pollRaw(srv, {}, 50, 'foo')
        assert.deepStrictEqual(r, { unsettled: true }) //契約: 其他函數名須由應用端註冊監聽回應, 本套件不回應
        srv.clearBroadcast()
    })

})
