import assert from 'assert'
import { mock } from 'node:test'
import evem from 'wsemi/src/evem.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import { delay, waitFor, countTimeout, trackTimers, captureConsole, hasCall, recordServer, pollRaw, advance, startPoll, flush, genBadFuns, withThrowGetter } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'


//本檔對應之契約(WServBroadcastServer之JSDoc, opt.verifyPolling與opt.checkTimeoutMs):
//使用端注入verifyPolling(input)驗證輪詢之身分; 每次[sys:polling]於任何副作用(建立佇列、在線身分、取出訊息)之前呼叫, 傳入輪詢之輸入(複本, 含clientId與固定鍵__sysToken__之token);
//回傳(或resolve)嚴格true才放行, 其他值、拋錯、reject或逾opt.checkTimeoutMs(預設10000毫秒)未結算一律拒絕: 以固定訊息[sys:polling] permission denied拒絕該次輪詢, 不建立任何狀態, 並發error事件供稽核;
//放行時行為同未注入; 未提供(undefined或null)時同步回應; 交使用端之data不論有無鉤子恆為{ clientId }(輸入之其他欄位含token皆不留存), 不改動呼叫端傳入之原物件;
//呼叫鉤子時在線之clientId, 於驗證期間已離線並重新進入者, 放行亦以同一固定訊息拒絕並發error事件(該clientId可能已改由他人使用); 離線而未重新進入者照常放行;
//給了但非可用之函數者於建構時以固定訊息拋錯(不殘留計時器、監聽與掛載屬性); 伺服端停止時在途之驗證立即結束, 該次輪詢以[sys:polling] stopped拒絕, 不建立任何狀態、不發任何事件


let KEY = '__sysToken__'
let TOKEN = 'tok-SECRET-123'
let DENIED = '[sys:polling] permission denied'
let HOOK_ERR = '[sys:polling] verifyPolling error'
let HOOK_TIMEOUT = '[sys:polling] verifyPolling (timeout) error'
let STOPPED = '[sys:polling] stopped'
let REENTERED = 'clientId re-entered during verification'

//made, 本檔建立之伺服端實體; 於afterEach一律停止(停止可重複呼叫), 使斷言失敗時不殘留計時器而讓mocha自行結束
let made = []

//gen, 建構伺服端(注入鉤子)並記錄進出與error事件
let gen = (verifyPolling, opt = {}) => {
    let srv = WServBroadcastServer(evem(), { verifyPolling, ...opt })
    made.push(srv)
    let ms = recordServer(srv)
    let enters = []
    let leaves = []
    let errs = []
    srv.on('clientEnter', (clientId, data) => {
        enters.push({ clientId, data })
    })
    srv.on('clientLeave', (clientId, data) => {
        leaves.push({ clientId, data })
    })
    srv.on('error', (e) => {
        errs.push(e)
    })
    return { srv, ms, enters, leaves, errs }
}

//noHookOpts, 未提供verifyPolling之各種寫法(undefined與null皆視為未提供)
let noHookOpts = [{}, { verifyPolling: undefined }, { verifyPolling: null }, undefined]

//genNoHook, 以未提供verifyPolling之設定建構伺服端並記錄進出事件
let genNoHook = (opt) => {
    let srv = WServBroadcastServer(evem(), opt)
    made.push(srv)
    let ms = recordServer(srv)
    let enters = []
    let leaves = []
    srv.on('clientEnter', (clientId, data) => {
        enters.push({ clientId, data })
    })
    srv.on('clientLeave', (clientId, data) => {
        leaves.push({ clientId, data })
    })
    return { srv, ms, enters, leaves }
}

//syncPoll, 模擬一次輪詢並回傳settled(): 回呼於emit返回前已結算者才有值(用以斷言同步回應)
let syncPoll = (srv, input) => {
    let settled = null
    let pm = {
        resolve: (v) => {
            settled = { resolve: v }
        },
        reject: (v) => {
            settled = { reject: v }
        },
    }
    srv.emit('execute', '[sys:polling]', input, pm)
    return { settled: () => settled }
}

//deferred, 可由測試決定何時結算之promise
let deferred = () => {
    let o = {}
    o.promise = new Promise((resolve, reject) => {
        o.resolve = resolve
        o.reject = reject
    })
    return o
}


describe('server verifyPolling', function() {

    afterEach(function() {
        made.forEach((srv) => {
            srv.clearBroadcast()
        })
        made.length = 0
    })

    describe('放行(嚴格true)', function() {

        it('sync與async之鉤子回true時, 行為同未注入: 回佇列、建立在線身分、發clientEnter; clientEnter之data恆為{ clientId }', async function() {
            let hooks = {
                sync: () => true,
                async: async () => true,
                thenable: () => ({ then: (res) => res(true) }),
            }
            for (let [name, hook] of Object.entries(hooks)) {
                let { srv, ms, enters } = gen(hook)
                let input = { clientId: 'a', [KEY]: TOKEN, note: 'n1' }
                let r = await pollRaw(srv, input, 100)
                assert.deepStrictEqual(r, { resolve: [] }, `${name}: 首輪回空陣列`) //契約: 放行時行為同未注入
                srv.broadcast('m1')
                let r2 = await pollRaw(srv, { clientId: 'a', [KEY]: TOKEN }, 100)
                assert.deepStrictEqual(r2, { resolve: [{ mode: 'broadcast', data: 'm1' }] }, `${name}: 取到其後之廣播`) //契約: 放行時行為同未注入
                assert.ok(await waitFor(() => ms.length >= 2), `${name}: 應發進場事件`)
                assert.deepStrictEqual(ms.slice(0, 2), ['enter|a', 'change|1'], name) //契約: 建立在線身分並發clientEnter、clientChange
                assert.deepStrictEqual(enters[0].data, { clientId: 'a' }, `${name}: clientEnter之data只含clientId`) //契約: 交使用端之data恆為{ clientId }
                assert.deepStrictEqual(input, { clientId: 'a', [KEY]: TOKEN, note: 'n1' }, `${name}: 不改動呼叫端傳入之輸入物件`) //契約: 不改動呼叫端傳入之原物件
                srv.clearBroadcast()
            }
        })

        it('token不出現在交使用端之任何資料: clientEnter、getClients、clientLeave(含clearBroadcast補發)', async function() {
            let { srv, ms, enters, leaves } = gen(() => true)
            await pollRaw(srv, { clientId: 'a', [KEY]: 'tok-A-1', x: 1 })
            await pollRaw(srv, { clientId: 'a', [KEY]: 'tok-A-2', x: 2 }) //token輪替
            await pollRaw(srv, { clientId: 'b', [KEY]: 'tok-B-1' })
            assert.ok(await waitFor(() => enters.length === 2))
            assert.deepStrictEqual(srv.getClients().map((v) => v.data).sort((p, q) => p.clientId < q.clientId ? -1 : 1), [{ clientId: 'a' }, { clientId: 'b' }]) //契約: 在線身分之data恆為{ clientId }
            srv.clearBroadcast()
            assert.ok(await waitFor(() => leaves.length === 2))
            let all = JSON.stringify({ enters, leaves, ms })
            assert.ok(!all.includes('tok-'), `事件資料不得含token, 實得: ${all}`) //契約: token不進入交使用端監聽之事件資料
            assert.deepStrictEqual(leaves.map((v) => v.data).sort((p, q) => p.clientId < q.clientId ? -1 : 1), [{ clientId: 'a' }, { clientId: 'b' }]) //契約: clientLeave之data恆為{ clientId }
        })

        it('鉤子收到輸入之複本(含clientId與token), 其改動不影響clientId與交使用端之data', async function() {
            let seen = []
            let { srv, enters } = gen((input) => {
                seen.push(input)
                input.clientId = 'evil'
                delete input[KEY]
                input.extra = 1
                return true
            })
            let input = { clientId: 'x', [KEY]: TOKEN, k: 'v' }
            await pollRaw(srv, input)
            assert.strict.equal(seen.length, 1)
            assert.notStrictEqual(seen[0], input) //契約: 傳入鉤子者為複本, 非呼叫端之原物件
            assert.deepStrictEqual(input, { clientId: 'x', [KEY]: TOKEN, k: 'v' }) //契約: 鉤子之改動不影響原輸入
            assert.ok(await waitFor(() => enters.length === 1))
            assert.strict.equal(enters[0].clientId, 'x') //契約: 檢查之clientId即使用之clientId
            assert.deepStrictEqual(enters[0].data, { clientId: 'x' }) //契約: 交使用端之data不受鉤子改動影響
            assert.deepStrictEqual(Object.keys(srv.getMessages()), ['x'])
            srv.clearBroadcast()
        })

        it('共用同一input之其他execute監聽於驗證期間改動輸入, 不影響clientId與交使用端之data(快照)', async function() {
            let d = deferred()
            let { srv, enters } = gen(() => d.promise)
            //同一事件物件上各execute監聽共用同一input; 此監聽註冊於本套件之後, 於本套件取得快照之後才執行
            srv.on('execute', (func, input) => {
                if (func === '[sys:polling]') {
                    input.clientId = 'evil'
                    input.extra = 'x'
                    input.k = 'changed'
                }
            })
            let p = pollRaw(srv, { clientId: 'x', [KEY]: TOKEN, k: 'v' }, 300)
            await delay(20)
            d.resolve(true)
            assert.deepStrictEqual(await p, { resolve: [] })
            assert.ok(await waitFor(() => enters.length === 1))
            assert.strict.equal(enters[0].clientId, 'x') //契約: 檢查之值即使用之值
            assert.deepStrictEqual(enters[0].data, { clientId: 'x' }) //契約: 交使用端之data取自驗證時之快照, 且恆為{ clientId }
            assert.deepStrictEqual(Object.keys(srv.getMessages()), ['x'])
        })

        it('輸入之clientId為每次讀取不同之getter時, 檢查之值即使用之值', async function() {
            let seqs = [['victim', 'owner'], ['owner', 'victim']]
            let outs = []
            for (let seq of seqs) {
                let reads = 0
                let input = { [KEY]: TOKEN }
                Object.defineProperty(input, 'clientId', {
                    enumerable: true,
                    get: () => seq[Math.min(reads++, 1)],
                })
                let { srv } = gen((x) => x.clientId === 'owner') //鉤子只放行owner
                let r = await pollRaw(srv, input)
                outs.push({ seq: seq.join('>'), r, keys: Object.keys(srv.getMessages()) })
                srv.clearBroadcast()
            }
            //契約: 鉤子看到之clientId即交給佇列與在線偵測者: 首讀為victim者鉤子與使用皆為victim(被拒, 無狀態); 首讀為owner者皆為owner(放行, 只有owner之佇列)
            assert.deepStrictEqual(outs, [
                { seq: 'victim>owner', r: { reject: DENIED }, keys: [] },
                { seq: 'owner>victim', r: { resolve: [] }, keys: ['owner'] },
            ])
        })

        it('輸入之token為每次讀取不同之getter時, 長度之檢查以複本之值為準, 不再讀原輸入', async function() {
            let n = 0
            let input = { clientId: 'a' }
            Object.defineProperty(input, KEY, {
                enumerable: true,
                get: () => {
                    n++
                    return n === 1 ? 'x'.repeat(16385) : 's'
                },
            })
            let nHook = 0
            let { srv } = gen(() => {
                nHook++
                return true
            })
            let outs = startPoll(srv, input)
            await flush()
            assert.deepStrictEqual(outs, [{ reject: '[sys:polling] invalid token' }]) //契約: 檢查之值即使用之值(皆取自複本)
            assert.deepStrictEqual([n, nHook], [1, 0]) //契約: 只讀取一次; 過長者不呼叫鉤子
        })

        it('輸入含循環參照時, 交使用端之data恰為{ clientId }(循環參照無從帶出token), 呼叫端之原物件不變', async function() {
            let { srv, enters } = gen(() => true)
            let input = { clientId: 'a', [KEY]: TOKEN }
            input.self = input
            await pollRaw(srv, input)
            assert.ok(await waitFor(() => enters.length === 1))
            assert.deepStrictEqual(enters[0].data, { clientId: 'a' }) //契約: 交使用端之data恆為{ clientId }, 不含token與其他欄位
            assert.ok(input[KEY] === TOKEN && input.self === input, '呼叫端之原物件不被改動') //契約: 不改動呼叫端傳入之原物件
        })

        it('驗證放行後不再讀取原輸入物件(快照)', async function() {
            let d = deferred()
            let reads = 0
            let handler = {
                get: (t, k) => {
                    reads++
                    return t[k]
                },
            }
            let input = new Proxy({ clientId: 'a', [KEY]: TOKEN }, handler)
            let { srv } = gen(() => d.promise)
            let p = pollRaw(srv, input, 300)
            await delay(20)
            let n = reads
            d.resolve(true)
            await p
            assert.ok(n > 0, '取得快照時應讀過原輸入')
            assert.strict.equal(reads, n, '放行後之處理不得再讀原輸入物件') //契約: 檢查之值即使用之值, 放行後不再依賴可被改動之原輸入
        })

        it('鉤子傳入之輸入含clientId與使用端放入之身分資訊', async function() {
            let seen = []
            let { srv } = gen((input) => {
                seen.push(input)
                return true
            })
            await pollRaw(srv, { clientId: 'a', [KEY]: TOKEN, other: { deep: [1, 2] } })
            assert.deepStrictEqual(seen, [{ clientId: 'a', [KEY]: TOKEN, other: { deep: [1, 2] } }]) //契約: 傳入輪詢之輸入(含clientId與token)
            srv.clearBroadcast()
        })

    })

    describe('拒絕', function() {

        it('鉤子回非true(含看似真之值)時以固定訊息拒絕, 不建立佇列與在線身分、不發進出事件, 發error事件', async function() {
            let values = [false, undefined, null, 0, 1, -1, NaN, '', 'true', 'x', {}, [], [true], { ok: true }, Object(true), 'user-1']
            for (let v of values) {
                for (let mode of ['sync', 'async']) {
                    let hook = mode === 'sync' ? () => v : async () => v
                    let { srv, ms, enters, errs } = gen(hook)
                    let r = await pollRaw(srv, { clientId: 'x', [KEY]: TOKEN })
                    let tag = `${mode} ${String(v)}`
                    assert.deepStrictEqual(r, { reject: DENIED }, `${tag}: 固定拒絕訊息`) //契約: 非嚴格true一律以固定訊息拒絕
                    assert.deepStrictEqual(srv.getMessages(), {}, `${tag}: 不建立佇列`) //契約: 拒絕不建立任何狀態
                    assert.deepStrictEqual(srv.getClients(), [], `${tag}: 不建立在線身分`) //契約: 拒絕不建立任何狀態
                    assert.ok(await waitFor(() => errs.length >= 1), `${tag}: 應發error事件`)
                    await delay(30)
                    assert.deepStrictEqual(ms, [], `${tag}: 不發clientEnter與clientChange`) //契約: 拒絕不觸發clientEnter
                    assert.deepStrictEqual(enters, [], tag)
                    assert.strict.equal(errs.length, 1, `${tag}: 恰一則error`) //契約: 拒絕發error事件供稽核
                    assert.deepStrictEqual(errs[0], { msg: DENIED, err: v }, tag) //契約: error事件內容為{ msg, err }, err為鉤子之回傳值
                    srv.clearBroadcast()
                }
            }
        })

        it('鉤子拋錯或reject視同拒絕: 固定拒絕訊息不含鉤子拋出之內容, 不建立任何狀態, 發error事件(err為所拋之值)', async function() {
            let secret = new Error(`db down for ${TOKEN}`)
            let thrown = [secret, 'str-throw', undefined, { code: 1 }]
            for (let v of thrown) {
                for (let mode of ['throw', 'reject']) {
                    let hook = () => Promise.reject(v)
                    if (mode === 'throw') {
                        hook = () => {
                            throw v
                        }
                    }
                    let { srv, ms, errs } = gen(hook)
                    let r = await pollRaw(srv, { clientId: 'x', [KEY]: TOKEN })
                    let tag = `${mode} ${String(v)}`
                    assert.deepStrictEqual(r, { reject: DENIED }, `${tag}: 固定拒絕訊息(不洩漏原因)`) //契約: 拋錯或reject視同拒絕, 回固定訊息
                    assert.deepStrictEqual(srv.getMessages(), {}, tag) //契約: 不建立任何狀態
                    assert.deepStrictEqual(srv.getClients(), [], tag) //契約: 不建立任何狀態
                    assert.ok(await waitFor(() => errs.length >= 1), `${tag}: 應發error事件`)
                    await delay(30)
                    assert.deepStrictEqual(ms, [], tag) //契約: 拒絕不觸發clientEnter
                    assert.strict.equal(errs.length, 1, tag)
                    assert.strict.equal(errs[0].msg, HOOK_ERR, tag) //契約: 鉤子本身失敗之稽核訊息
                    assert.strict.equal(errs[0].err, v, tag) //契約: err為所拋之值
                    srv.clearBroadcast()
                }
            }
        })

        it('鉤子回thenable(非Promise)時依Promise規則吸收: resolve非true或reject皆視同拒絕', async function() {
            let cases = [
                { name: 'thenable resolve false', hook: () => ({ then: (res) => res(false) }), msg: DENIED, err: false },
                { name: 'thenable reject', hook: () => ({ then: (res, rej) => rej('t-rej') }), msg: HOOK_ERR, err: 't-rej' },
                { name: 'Promise reject 字串', hook: () => Promise.reject('s-rej'), msg: HOOK_ERR, err: 's-rej' },
                { name: 'async 函數 return undefined', hook: async () => {}, msg: DENIED, err: undefined },
            ]
            for (let c of cases) {
                let { srv, errs } = gen(c.hook)
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'x' }), { reject: DENIED }, c.name) //契約: 非嚴格true一律以固定訊息拒絕
                assert.deepStrictEqual(srv.getMessages(), {}, c.name) //契約: 拒絕不建立任何狀態
                assert.ok(await waitFor(() => errs.length >= 1), c.name)
                assert.deepStrictEqual(errs[0], { msg: c.msg, err: c.err }, c.name) //契約: 鉤子回傳非true與鉤子失敗之error訊息分別為permission denied與verifyPolling error
            }
        })

        it('已在線者被拒絕時, 不取走其佇列、仍在線; 其後放行即恢復', async function() {
            let allow = true
            let { srv, errs } = gen(() => allow)
            await pollRaw(srv, { clientId: 'a', v: 1 })
            srv.broadcast('m1')
            allow = false
            let r = await pollRaw(srv, { clientId: 'a', v: 2 })
            assert.deepStrictEqual(r, { reject: DENIED })
            assert.deepStrictEqual(srv.getMessages().a, [{ mode: 'broadcast', data: 'm1' }]) //契約: 拒絕時不取出訊息(不洩漏、不遺失)
            assert.deepStrictEqual(srv.getClients().map((v) => v.data), [{ clientId: 'a' }]) //契約: 拒絕時不移除在線身分(不刷新在線期限見「在線期限(假時鐘)」一案)
            allow = true
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', v: 3 }), { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //契約: 放行即恢復, 取到先前保留之訊息
            assert.ok(await waitFor(() => errs.length >= 1))
            await delay(30)
            assert.strict.equal(errs.length, 1) //契約: 只有被拒絕那次發error
            srv.clearBroadcast()
        })

        it('灌入多個不同clientId(皆被拒)時, 不建立任何佇列與在線身分', async function() {
            let { srv, ms, errs } = gen(() => false)
            for (let i = 0; i < 200; i++) {
                let r = await pollRaw(srv, { clientId: `c${i}`, [KEY]: '' })
                assert.deepStrictEqual(r, { reject: DENIED })
            }
            assert.deepStrictEqual(srv.getMessages(), {}) //契約: 拒絕不建立任何狀態
            assert.deepStrictEqual(srv.getClients(), [])
            srv.broadcast('secret')
            assert.deepStrictEqual(srv.getMessages(), {}) //契約: 被拒者不在線, 收不到廣播
            assert.ok(await waitFor(() => errs.length === 200))
            assert.deepStrictEqual(ms, [])
            srv.clearBroadcast()
        })

        it('放行後回覆本身拋錯時, 以輪詢處理失敗通知並拒絕該次輪詢; 拒絕亦拋錯時只通知, 不產生未處理的rejection', async function() {
            let { srv, errs } = gen(() => true)
            let rejected = null
            let pm1 = {
                resolve: () => {
                    throw new Error('resolve boom')
                },
                reject: (v) => {
                    rejected = v
                },
            }
            srv.emit('execute', '[sys:polling]', { clientId: 'a' }, pm1)
            assert.ok(await waitFor(() => rejected !== null))
            assert.strict.equal(rejected, '[sys:polling] error') //契約: 放行後處理失敗時拒絕該次輪詢(請求不懸置)
            assert.ok(await waitFor(() => errs.length >= 1))
            assert.strict.equal(errs[0].msg, '[sys:polling] error') //契約: 輪詢處理失敗發{ msg: '[sys:polling] error', err }
            assert.strict.equal(errs[0].err.message, 'resolve boom')

            let unhandled = []
            let onUn = (e) => {
                unhandled.push(e)
            }
            process.on('unhandledRejection', onUn)
            try {
                let pm2 = {
                    resolve: () => {
                        throw new Error('r1')
                    },
                    reject: () => {
                        throw new Error('r2')
                    },
                }
                srv.emit('execute', '[sys:polling]', { clientId: 'b' }, pm2)
                assert.ok(await waitFor(() => errs.length >= 3), '回覆與拒絕各失敗一次, 皆應通知')
                await delay(50)
                assert.deepStrictEqual(errs.slice(1).map((e) => e.err.message), ['r1', 'r2'])
                assert.deepStrictEqual(unhandled, []) //契約: 失敗不成為未處理的rejection(不使行程崩潰)
            }
            finally {
                process.off('unhandledRejection', onUn)
            }
        })

        it('同一clientId之兩個驗證交錯結算(後到者先完成)時, 兩者皆處理, 只有一個佇列與在線身分, 訊息不重複', async function() {
            let ds = [deferred(), deferred(), deferred()]
            ds[2].resolve(true)
            let n = 0
            let { srv, enters } = gen(() => ds[n++].promise)
            let p1 = pollRaw(srv, { clientId: 'a', v: 1 }, 500)
            let p2 = pollRaw(srv, { clientId: 'a', v: 2 }, 500)
            await delay(20)
            ds[1].resolve(true)
            assert.deepStrictEqual(await p2, { resolve: [] }) //後到者先完成: 先建立佇列
            srv.broadcast('m1')
            ds[0].resolve(true)
            assert.deepStrictEqual(await p1, { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //先到者後完成: 取走其間廣播之訊息
            assert.deepStrictEqual(Object.keys(srv.getMessages()), ['a']) //契約: 同一clientId只有一個佇列
            assert.strict.equal(srv.getClients().length, 1) //契約: 同一clientId只有一個在線身分
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', v: 3 }), { resolve: [] }) //契約: 訊息至多取走一次, 不重複
            assert.ok(await waitFor(() => enters.length >= 1))
            await delay(30)
            assert.strict.equal(enters.length, 1) //契約: 同一clientId只進場一次
        })

        it('拒絕且無error監聽者時改以console.error輸出, 不拋錯', async function() {
            let tr = genTracer()
            let srv = WServBroadcastServer(evem(), { verifyPolling: () => false, onTrace: tr.onTrace })
            made.push(srv)
            let logs = await captureConsole(async () => {
                let r = await pollRaw(srv, { clientId: 'x' })
                assert.deepStrictEqual(r, { reject: DENIED })
                await tr.wait({ type: 'report', src: 'error', via: 'console' }) //待本套件改以console.error通報(error事件已排定而於1ms後派發)
            }, 'error')
            assert.ok(hasCall(logs, DENIED), `應以console.error輸出, 實得: ${JSON.stringify(logs)}`) //契約: 本套件之error無監聽者時改以console.error輸出
            srv.clearBroadcast()
        })

        it('併發: 兩個驗證同時在途, 先拒後放, 只有放行者建立狀態', async function() {
            let ds = { bad: deferred(), good: deferred() }
            let { srv, ms, errs } = gen((input) => ds[input.clientId].promise)
            let pBad = pollRaw(srv, { clientId: 'bad' }, 300)
            let pGood = pollRaw(srv, { clientId: 'good' }, 300)
            await delay(20)
            assert.deepStrictEqual(srv.getMessages(), {}) //契約: 驗證在途時尚無任何副作用
            ds.bad.resolve(false)
            ds.good.resolve(true)
            assert.deepStrictEqual(await pBad, { reject: DENIED })
            assert.deepStrictEqual(await pGood, { resolve: [] })
            assert.deepStrictEqual(Object.keys(srv.getMessages()), ['good']) //契約: 只有放行者建立佇列
            assert.deepStrictEqual(srv.getClients().map((v) => v.key), ['good'])
            assert.ok(await waitFor(() => ms.length >= 2))
            assert.deepStrictEqual(ms.slice(0, 2), ['enter|good', 'change|1'])
            assert.ok(await waitFor(() => errs.length >= 1))
            await delay(30)
            assert.strict.equal(errs.length, 1)
            srv.clearBroadcast()
        })

    })

    describe('呼叫時點與範圍', function() {

        it('鉤子於任何副作用之前呼叫: 呼叫當下尚無佇列、在線身分與進出事件', async function() {
            let snap = null
            let g = gen((input) => {
                snap = {
                    messages: Object.keys(g.srv.getMessages()),
                    clients: g.srv.getClients().map((v) => v.key),
                    ms: g.ms.slice(),
                }
                return true
            })
            await pollRaw(g.srv, { clientId: 'other' })
            assert.ok(await waitFor(() => g.ms.length >= 2))
            let msBefore = g.ms.slice()
            await pollRaw(g.srv, { clientId: 'x', [KEY]: TOKEN })
            assert.deepStrictEqual(snap.messages, ['other'], '呼叫當下不得已有x之佇列') //契約: 鉤子於建立佇列之前呼叫
            assert.deepStrictEqual(snap.clients, ['other'], '呼叫當下不得已有x之在線身分') //契約: 鉤子於建立在線身分之前呼叫
            assert.deepStrictEqual(snap.ms, msBefore) //契約: 鉤子於觸發clientEnter之前呼叫
            assert.deepStrictEqual(Object.keys(g.srv.getMessages()).sort(), ['other', 'x'])
            g.srv.clearBroadcast()
        })

        it('鉤子於取出訊息之前呼叫: 呼叫當下該clientId之佇列內容尚在', async function() {
            let seen = null
            let g = gen((input) => {
                seen = g.srv.getMessages().a
                return true
            })
            await pollRaw(g.srv, { clientId: 'a' })
            g.srv.broadcast('m1')
            await pollRaw(g.srv, { clientId: 'a' })
            assert.deepStrictEqual(seen, [{ mode: 'broadcast', data: 'm1' }]) //契約: 鉤子於取出(清空)訊息之前呼叫
            g.srv.clearBroadcast()
        })

        it('只對[sys:polling]呼叫鉤子; clientId不合者先拒絕, 不呼叫鉤子、不發error', async function() {
            let n = 0
            let { srv, errs } = gen(() => {
                n++
                return true
            })
            let r = await pollRaw(srv, { clientId: 'a' }, 50, 'foo')
            assert.deepStrictEqual(r, { unsettled: true }) //契約: 其他函數名本套件不回應
            for (let input of [{}, { clientId: '' }, null, { clientId: 123 }, { clientId: ['a'] }]) {
                assert.deepStrictEqual(await pollRaw(srv, input), { reject: '[sys:polling] invalid clientId' }, JSON.stringify(input)) //契約: clientId不是長度1至128之字串者拒絕(R02)
            }
            await delay(30)
            assert.strict.equal(n, 0) //契約: 驗證只針對有效之輪詢
            assert.deepStrictEqual(errs, []) //契約: 無效clientId不發error
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'ok' }), { resolve: [] })
            assert.strict.equal(n, 1) //對照: 有效之[sys:polling]恰呼叫鉤子一次(排除鉤子根本未接上而使上列斷言空洞成立)
            srv.clearBroadcast()
        })

    })

    describe('停止', function() {

        it('驗證在途時clearBroadcast: 不待鉤子結算即以固定訊息拒絕; 其後鉤子解析為true亦不建立任何狀態、不發任何事件', async function() {
            let d = deferred()
            let { srv, ms, enters, leaves, errs } = gen(() => d.promise)
            let outs = startPoll(srv, { clientId: 'x', [KEY]: TOKEN })
            await delay(10)
            assert.deepStrictEqual(outs, []) //前提: 驗證在途, 尚未回覆
            srv.clearBroadcast()
            await flush()
            assert.deepStrictEqual(outs, [{ reject: STOPPED }]) //契約: 停止當下即結束在途之驗證並回覆, 不等鉤子
            d.resolve(true)
            await delay(30)
            assert.deepStrictEqual(outs, [{ reject: STOPPED }]) //契約: 鉤子其後之結果捨棄, 不重複回覆
            assert.deepStrictEqual(srv.getMessages(), {}) //契約: 停止後不建立佇列
            assert.deepStrictEqual(srv.getClients(), []) //契約: 停止後不建立在線身分(亦不再啟動在線偵測)
            assert.deepStrictEqual([ms, enters, leaves, errs], [[], [], [], []]) //契約: 停止後不再派發本套件之事件
        })

        it('驗證在途時clearBroadcast, 其後鉤子解析為false或拋錯: 回覆同為停止之固定訊息, 不發error、不成為未處理之rejection', async function() {
            let unhandled = []
            let onUn = (e) => {
                unhandled.push(e)
            }
            process.on('unhandledRejection', onUn)
            try {
                for (let mode of ['false', 'reject']) {
                    let d = deferred()
                    let { srv, ms, errs } = gen(() => d.promise)
                    let outs = startPoll(srv, { clientId: 'x' })
                    await delay(10)
                    srv.clearBroadcast()
                    if (mode === 'false') {
                        d.resolve(false)
                    }
                    else {
                        d.reject(new Error('boom'))
                    }
                    await delay(30)
                    assert.deepStrictEqual(outs, [{ reject: STOPPED }], mode) //契約: 停止時在途之輪詢以固定訊息拒絕
                    assert.deepStrictEqual([ms, errs], [[], []], mode) //契約: 停止後不再派發本套件之事件(含error)
                }
                assert.deepStrictEqual(unhandled, []) //契約: 鉤子其後之結果捨棄
            }
            finally {
                process.off('unhandledRejection', onUn)
            }
        })

        it('多筆驗證在途時clearBroadcast: 全部立即回覆, 時限計時器一併清除', async function() {
            let tk = trackTimers()
            try {
                let { srv, ms, errs } = gen(() => new Promise(() => {}))
                let outs = ['a', 'b', 'c'].map((clientId) => startPoll(srv, { clientId }))
                assert.strict.equal(tk.live(), 4) //前提: 修剪計時器一個與三筆在途驗證之時限計時器
                srv.clearBroadcast()
                await flush()
                assert.deepStrictEqual(outs, [[{ reject: STOPPED }], [{ reject: STOPPED }], [{ reject: STOPPED }]]) //契約: 結束全部在途之驗證
                assert.strict.equal(tk.live(), 0) //契約: 停止後行程可立即結束(不被時限計時器撐住)
                assert.deepStrictEqual([ms, errs], [[], []]) //契約: 不發任何事件
            }
            finally {
                tk.restore()
            }
        })

        it('於鉤子內同步呼叫clearBroadcast: 該次輪詢以停止之固定訊息拒絕, 即使鉤子回傳true', async function() {
            let g = gen(() => {
                g.srv.clearBroadcast()
                return true
            })
            let outs = startPoll(g.srv, { clientId: 'x' })
            await flush()
            assert.deepStrictEqual(outs, [{ reject: STOPPED }]) //契約: 停止為終態, 不因鉤子放行而建立狀態
            assert.deepStrictEqual([g.srv.getMessages(), g.srv.getClients(), g.errs], [{}, [], []])
        })

        it('於鉤子內同步呼叫clearBroadcast而鉤子之結果永不結算: 立即以停止之固定訊息拒絕, 時限計時器一併清除', async function() {
            let g = gen(() => {
                g.srv.clearBroadcast()
                return new Promise(() => {})
            })
            let tk = trackTimers()
            try {
                let outs = startPoll(g.srv, { clientId: 'x' })
                await flush()
                assert.deepStrictEqual(outs, [{ reject: STOPPED }]) //契約: 停止當下即結束在途之驗證, 含停止發生於呼叫鉤子期間者
                assert.strict.equal(tk.live(), 0) //契約: 停止後行程可立即結束(不被時限計時器撐住)
            }
            finally {
                tk.restore()
            }
        })

        it('一筆驗證已結算、另一筆在途時clearBroadcast: 在途者仍立即以停止之固定訊息拒絕', async function() {
            let { srv } = gen((input) => input.clientId === 'a' ? true : new Promise(() => {}))
            let outA = startPoll(srv, { clientId: 'a' })
            let outs = startPoll(srv, { clientId: 'b' }) //a結算之前即已在途
            await flush()
            assert.deepStrictEqual([outA, outs], [[{ resolve: [] }], []]) //前提: a已結算, b仍在途
            srv.clearBroadcast()
            await flush()
            assert.deepStrictEqual(outs, [{ reject: STOPPED }]) //契約: 各筆驗證各自登記, 他筆結算不影響在途者
        })

        it('停止後才到之輪詢不呼叫鉤子', async function() {
            let n = 0
            let { srv } = gen(() => {
                n++
                return true
            })
            srv.clearBroadcast()
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'x' }, 50), { unsettled: true }) //契約: 停止後才到之輪詢本套件不處理(監聽已移除)
            assert.strict.equal(n, 0) //契約: 停止後不再驗證
        })

    })

    describe('在線期限(假時鐘)', function() {

        it('被拒絕之輪詢不刷新在線期限, 自然離線之clientLeave仍按最後一次放行起算; 其data恆為{ clientId }', async function() {
            //在線逾時(固定10秒)本身即規格, 以假時鐘(含Date, 在線偵測以Date.now判定)推進, 不等真實時間
            mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
            try {
                let allow = true
                let { srv, leaves } = gen(() => allow)
                let tLeave = 0
                srv.on('clientLeave', () => {
                    tLeave = Date.now()
                })
                let t0 = Date.now()
                await pollRaw(srv, { clientId: 'a', [KEY]: 'tok-A', x: 1 }) //唯一一次放行
                advance(4000)
                allow = false
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: 'tok-B', x: 2 }), { reject: DENIED }) //4秒時被拒
                advance(3500)
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: 'tok-C', x: 3 }), { reject: DENIED }) //7.5秒時被拒
                advance(2600) //推進至10.1秒: 若被拒絕之輪詢刷新期限, 離線會晚於17.5秒
                assert.strict.equal(leaves.length, 1, '應於放行後約10秒自然離線')
                let dt = tLeave - t0
                assert.ok(dt > 10000 && dt <= 10100, `自然離線應在最後一次放行後10秒起之第一個偵測點, 實得${dt}ms`) //契約: 被拒絕不刷新在線身分
                assert.deepStrictEqual(leaves[0], { clientId: 'a', data: { clientId: 'a' } }) //契約: clientLeave之data恆為{ clientId }
            }
            finally {
                mock.timers.reset()
            }
        })

    })

    describe('驗證期間離線並重新進入(假時鐘)', function() {

        beforeEach(function() {
            //在線逾時(固定10秒)本身即規格, 以假時鐘推進; 微任務以flush排空(setImmediate不替換)
            mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
        })

        afterEach(function() {
            made.forEach((srv) => {
                srv.clearBroadcast()
            })
            mock.timers.reset()
        })

        //genSlow, 輸入帶slow者之鉤子結果由測試以rels決定, 其餘立即放行; 時限大於在線逾時, 使驗證可跨過離線
        let genSlow = () => {
            let rels = []
            let g = gen((input) => {
                if (input.slow) {
                    return new Promise((resolve) => {
                        rels.push(resolve)
                    })
                }
                return true
            }, { checkTimeoutMs: 60000 })
            return { ...g, rels }
        }

        it('在線者之驗證跨過離線, 其間同一clientId已重新進入: 放行者以固定訊息拒絕並發error, 不取走後者之訊息、不刷新其在線期限', async function() {
            let { srv, rels, errs, leaves } = genSlow()
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: 'tok-A' }), { resolve: [] })
            advance(2000)
            let out1 = startPoll(srv, { clientId: 'a', [KEY]: 'tok-A', slow: 1 })
            let out2 = startPoll(srv, { clientId: 'a', [KEY]: 'tok-A', slow: 2 })
            advance(8060) //10060毫秒
            assert.strict.equal(leaves.length, 1) //前提: 已離線
            let outB = startPoll(srv, { clientId: 'a', [KEY]: 'tok-B' }) //他人以同一clientId進入
            await flush()
            assert.deepStrictEqual(outB, [{ resolve: [] }])
            srv.broadcast('for-B')
            advance(4000)
            rels[0](true)
            rels[1](false)
            await flush()
            advance(5)
            assert.deepStrictEqual([out1, out2], [[{ reject: DENIED }], [{ reject: DENIED }]]) //契約: 已重新進入者, 先前在途之放行不生效, 回前端之訊息不透露原因
            assert.deepStrictEqual(errs, [{ msg: DENIED, err: REENTERED }, { msg: DENIED, err: false }]) //契約: 每次被拒絕各發一則error; 鉤子自己拒絕者err為其回傳值
            assert.deepStrictEqual(srv.getMessages(), { a: [{ mode: 'broadcast', data: 'for-B' }] }) //契約: 不取用重新進入者之佇列
            advance(6095) //20160毫秒: 若被拒絕之輪詢刷新期限, 離線會晚於24060毫秒
            assert.strict.equal(leaves.length, 2) //契約: 不刷新重新進入者之在線期限
        })

        it('重新進入者之訊息由其自己之下一輪取得; 被拒絕之前端其後照常輪詢', async function() {
            let { srv, rels } = genSlow()
            await pollRaw(srv, { clientId: 'a' })
            let outs = startPoll(srv, { clientId: 'a', slow: 1 })
            advance(10060)
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }), { resolve: [] })
            srv.broadcast('m1')
            rels[0](true)
            await flush()
            assert.deepStrictEqual(outs, [{ reject: DENIED }]) //前提: 在途者已被拒絕
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }), { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //契約: 訊息未被在途者取走
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }), { resolve: [] }) //契約: 拒絕不影響其後之輪詢
        })

        it('在線者之驗證跨過離線而無人重新進入: 照常放行, 取得新的空佇列並重新進入在線', async function() {
            let { srv, rels, ms, errs } = genSlow()
            await pollRaw(srv, { clientId: 'a' })
            srv.broadcast('old')
            let outs = startPoll(srv, { clientId: 'a', slow: 1 })
            advance(10060)
            assert.deepStrictEqual([srv.getClients(), srv.getMessages()], [[], {}]) //前提: 已離線
            rels[0](true)
            await flush()
            advance(5)
            assert.deepStrictEqual(outs, [{ resolve: [] }]) //契約: 不以離線為由拒絕; 離線前之廣播已丟棄
            assert.deepStrictEqual(ms, ['enter|a', 'change|1', 'leave|a', 'change|0', 'enter|a', 'change|1'])
            assert.deepStrictEqual(errs, [])
        })

        it('未離線之期間, 同一clientId之其他輪詢已先放行並取走訊息: 先前在途者其後放行仍通過', async function() {
            let { srv, rels, errs } = genSlow()
            await pollRaw(srv, { clientId: 'a' })
            let outs = startPoll(srv, { clientId: 'a', slow: 1 })
            srv.broadcast('m1')
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }), { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //其他輪詢先取走m1
            srv.broadcast('m2')
            advance(1500) //驗證耗時須不為0, 否則與未經等待者無從分辨
            rels[0](true)
            await flush()
            advance(5)
            assert.deepStrictEqual(outs, [{ resolve: [{ mode: 'broadcast', data: 'm2' }] }]) //契約: 同一段在線期間內不因他筆輪詢而拒絕, 訊息不重複
            assert.deepStrictEqual(errs, [])
        })

        it('回覆之訊息為獨立之陣列: 其後之廣播不出現在已回覆者', async function() {
            let { srv } = genSlow()
            await pollRaw(srv, { clientId: 'a' })
            srv.broadcast('m1')
            let r = await pollRaw(srv, { clientId: 'a' })
            srv.broadcast('m2')
            assert.deepStrictEqual(r, { resolve: [{ mode: 'broadcast', data: 'm1' }] }) //契約: 已回覆之內容不隨其後之廣播改變
            assert.deepStrictEqual(srv.getMessages(), { a: [{ mode: 'broadcast', data: 'm2' }] })
        })

    })

    describe('時限(opt.checkTimeoutMs, 假時鐘)', function() {

        beforeEach(function() {
            //時限本身即規格, 以假時鐘推進; 微任務以flush排空(setImmediate不替換)
            mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
        })

        afterEach(function() {
            made.forEach((srv) => {
                srv.clearBroadcast()
            })
            mock.timers.reset()
        })

        it('鉤子永不結算: 於時限到時以固定訊息拒絕(預設10000毫秒, 給50者50毫秒), 恰發一則error, 不建立任何狀態', async function() {
            for (let [opt, ms] of [[{}, 10000], [{ checkTimeoutMs: undefined }, 10000], [{ checkTimeoutMs: null }, 10000], [{ checkTimeoutMs: 50 }, 50]]) {
                let tag = JSON.stringify(opt)
                let g = gen(() => new Promise(() => {}), opt)
                let outs = startPoll(g.srv, { clientId: 'a', [KEY]: TOKEN })
                advance(ms - 1)
                await flush()
                assert.deepStrictEqual(outs, [], `${tag}: 時限前1毫秒尚未回覆`) //契約: 時限之值
                advance(1)
                await flush()
                assert.deepStrictEqual(outs, [{ reject: DENIED }], `${tag}: 時限到即拒絕`) //契約: 逾時一律拒絕, 回前端之訊息不透露原因
                advance(5) //error事件於1毫秒後派發
                assert.strict.equal(g.errs.length, 1, tag) //契約: 恰一則error事件
                assert.strict.equal(g.errs[0].msg, HOOK_TIMEOUT, tag) //契約: 逾時之稽核訊息
                assert.ok(g.errs[0].err instanceof Error, tag)
                assert.strict.equal(g.errs[0].err.message, `timeout[${ms}ms]`, tag) //契約: err為逾時錯誤
                assert.deepStrictEqual([g.srv.getMessages(), g.srv.getClients(), g.ms], [{}, [], []], tag) //契約: 拒絕不建立任何狀態
                g.srv.clearBroadcast()
            }
        })

        it('逾時之後鉤子才得到結果(true、false、reject): 捨棄, 不建立狀態、不再回覆或發事件、不成為未處理之rejection', async function() {
            let unhandled = []
            let onUn = (e) => {
                unhandled.push(e)
            }
            process.on('unhandledRejection', onUn)
            try {
                for (let mode of ['true', 'false', 'reject']) {
                    let d = deferred()
                    let g = gen(() => d.promise, { checkTimeoutMs: 50 })
                    let outs = startPoll(g.srv, { clientId: 'a' })
                    advance(50)
                    await flush()
                    advance(5)
                    assert.strict.equal(g.errs.length, 1, mode) //前提: 已逾時
                    if (mode === 'reject') {
                        d.reject(new Error('late boom'))
                    }
                    else {
                        d.resolve(mode === 'true')
                    }
                    await flush()
                    advance(100)
                    await flush()
                    assert.deepStrictEqual(outs, [{ reject: DENIED }], mode) //契約: 只回覆一次
                    assert.strict.equal(g.errs.length, 1, mode) //契約: 不再發事件
                    assert.deepStrictEqual([g.srv.getMessages(), g.srv.getClients(), g.ms], [{}, [], []], mode) //契約: 逾時後之放行不生效
                    g.srv.clearBroadcast()
                }
                assert.deepStrictEqual(unhandled, []) //契約: 不成為未處理之rejection
            }
            finally {
                process.off('unhandledRejection', onUn)
            }
        })

        it('逾時者不留存於在途之紀錄', async function() {
            //取得集合之作法見〈時限與鉤子結果之分辨〉末案
            let sets = new Set()
            let add0 = Set.prototype.add
            let { srv } = gen(() => new Promise(() => {}), { checkTimeoutMs: 50 })
            let m = mock.method(Set.prototype, 'add', function(v) {
                if (v instanceof Promise) {
                    add0.call(sets, this)
                }
                return add0.call(this, v)
            })
            try {
                for (let i = 0; i < 3; i++) {
                    startPoll(srv, { clientId: `c${i}` })
                }
            }
            finally {
                m.mock.restore()
            }
            assert.deepStrictEqual([...sets].map((s) => s.size), [3]) //前提: 在途時記三筆
            advance(50)
            await flush()
            assert.deepStrictEqual([...sets].map((s) => s.size), [0]) //契約: 鉤子永不結算者亦於時限到時移除(每筆至多保留一個時限)
        })

        it('checkTimeoutMs之有效值(1、數字字串、2147483647)照用, 無效值取預設10000', async function() {
            let start = (checkTimeoutMs) => {
                let g = gen(() => new Promise(() => {}), { checkTimeoutMs })
                return startPoll(g.srv, { clientId: 'a' })
            }
            let outs1 = start(1)
            let outs500 = start('500')
            let outsMax = start(2147483647)
            let bads = [0, -1, 1.5, 2147483648, 'x', '0x10', '', true, Infinity, {}].map((v) => [String(v), start(v)])
            await flush()
            assert.deepStrictEqual(outs1, [])
            advance(1)
            await flush()
            assert.deepStrictEqual(outs1, [{ reject: DENIED }]) //契約: 下限1為有效
            advance(498)
            await flush()
            assert.deepStrictEqual(outs500, [])
            advance(1)
            await flush()
            assert.deepStrictEqual(outs500, [{ reject: DENIED }]) //契約: 數字字串轉為數值
            advance(9499)
            await flush()
            for (let [tag, outs] of bads) {
                assert.deepStrictEqual(outs, [], `checkTimeoutMs=${tag}: 9999毫秒時尚未回覆`) //契約: 無效取預設
            }
            advance(1)
            await flush()
            for (let [tag, outs] of bads) {
                assert.deepStrictEqual(outs, [{ reject: DENIED }], `checkTimeoutMs=${tag}: 10000毫秒時拒絕`) //契約: 無效取預設
            }
            assert.deepStrictEqual(outsMax, []) //契約: 上限2147483647為有效(不取預設, 亦不溢位)
        })

    })

    describe('時限與鉤子結果之分辨', function() {

        it('鉤子自己以看似逾時或取消之值拒絕: 仍為verifyPolling error, err為原值', async function() {
            for (let v of [{ code: 'TIMEOUT' }, { reason: 'cancelled' }, null, undefined, Object.assign(new Error('timeout[10000ms]'), { code: 'TIMEOUT' })]) {
                let { srv, errs } = gen(() => Promise.reject(v))
                let outs = startPoll(srv, { clientId: 'a' })
                await flush()
                assert.deepStrictEqual(outs, [{ reject: DENIED }])
                assert.ok(await waitFor(() => errs.length >= 1))
                assert.strict.equal(errs[0].msg, HOOK_ERR) //契約: 鉤子自己拒絕者不判為逾時
                assert.strict.equal(errs[0].err, v) //契約: err為所拋之原值
            }
        })

        it('鉤子同步忙碌逾時限而回傳true: 仍放行(時限無法中斷同步執行之鉤子)', async function() {
            let { srv } = gen(() => {
                let t = Date.now()
                while (Date.now() - t < 20) {
                    //同步忙碌
                }
                return true
            }, { checkTimeoutMs: 1 })
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }, 300), { resolve: [] }) //契約: 時限對同步執行之鉤子無效
        })

        it('驗證結算後時限計時器即清除, 亦不留存該次驗證之紀錄', async function() {
            //以Set.prototype.add取得存放在途驗證(Promise)之集合, 驗其隨結算釋放: 留存者不影響回覆, 只能由集合之大小看出
            let sets = []
            let add0 = Set.prototype.add
            let hook = deferred()
            let { srv, errs } = gen(() => hook.promise)
            let outs = null
            let tk = trackTimers()
            try {
                let m = mock.method(Set.prototype, 'add', function(v) {
                    if (v instanceof Promise && !sets.includes(this)) {
                        sets.push(this)
                    }
                    return add0.call(this, v)
                })
                try {
                    outs = startPoll(srv, { clientId: 'a' })
                }
                finally {
                    m.mock.restore()
                }
                assert.deepStrictEqual(sets.map((s) => s.size), [1]) //前提: 在途時恰記一筆
                assert.strict.equal(tk.live(), 1) //前提: 在途時有一個時限計時器
                hook.resolve(false)
                await flush()
                assert.deepStrictEqual(outs, [{ reject: DENIED }])
                assert.deepStrictEqual(sets.map((s) => s.size), [0]) //契約: 結算後不留存(遠端不能使之增加)
                assert.ok(await waitFor(() => errs.length === 1)) //error之派發計時器已觸發
                assert.strict.equal(tk.live(), 0) //契約: 結算後即清除時限計時器
            }
            finally {
                tk.restore()
            }
        })

    })

    describe('token長度', function() {

        it('有無鉤子皆同: 字串長度16384者有效, 16385者以固定訊息拒絕, 不呼叫鉤子、不建立狀態、不發事件', async function() {
            for (let withHook of [true, false]) {
                let seen = []
                let hook = (input) => {
                    seen.push(input[KEY].length)
                    return true
                }
                let { srv, ms, errs } = gen(withHook ? hook : null)
                let tag = withHook ? '有鉤子' : '無鉤子'
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'b', [KEY]: 'x'.repeat(16385) }), { reject: '[sys:polling] invalid token' }, tag) //契約: 長度大於16384者拒絕
                await delay(10)
                assert.deepStrictEqual([seen, ms, errs, srv.getClients(), srv.getMessages()], [[], [], [], [], {}], tag) //契約: 不呼叫鉤子、不發事件、不建立狀態
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: 'x'.repeat(16384) }), { resolve: [] }, tag) //契約: 等於上限者有效
                assert.deepStrictEqual(seen, withHook ? [16384] : [], tag)
            }
        })

        it('長度以字串之length計(非位元組數): 16384個中文字者有效', async function() {
            for (let hook of [() => true, null]) {
                let { srv } = gen(hook)
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: '權'.repeat(16384) }), { resolve: [] }) //契約: 長度以length計
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: '權'.repeat(16385) }), { reject: '[sys:polling] invalid token' }) //契約: 同上
            }
        })

        it('非字串之token不限長度, 照常交鉤子判斷', async function() {
            let seen = []
            let { srv } = gen((input) => {
                seen.push(Array.isArray(input[KEY]) ? input[KEY].length : input[KEY])
                return true
            })
            for (let v of [Array(20000).fill(0), 123, null, undefined]) {
                assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a', [KEY]: v }), { resolve: [] }) //契約: 只限制字串
            }
            assert.deepStrictEqual(seen, [20000, 123, null, undefined])
        })

    })

    describe('建構與相容', function() {

        it('verifyPolling給了但非函數(undefined與null除外)時建構即拋錯, 不殘留計時器、監聽與掛載屬性', function() {
            let bad = [true, false, 0, 1, 'fn', '', {}, [], Symbol('x'), Object(true)]
            for (let v of bad) {
                let ev = evem()
                let n0 = countTimeout()
                assert.throws(() => {
                    made.push(WServBroadcastServer(ev, { verifyPolling: v })) //契約成立時建構即拋錯而不會登記; 紅燈時登記以便afterEach停止
                }, (err) => err.message === 'invalid opt.verifyPolling: must be a function', String(typeof v) + ' ' + String(v?.toString?.())) //契約: 給了非函數者於建構時以固定訊息拋錯(不得靜默放行)
                assert.strict.equal(countTimeout(), n0, '不殘留計時器') //契約: 建構失敗時不留下計時器(R04)
                assert.strict.equal(ev.listenerCount('execute'), 0, '不殘留監聽') //契約: 建構失敗時不留下監聽(R04)
                assert.strict.equal(ev.broadcast, undefined, '不掛載屬性') //契約: 先驗後配
                assert.strict.equal(ev.clearBroadcast, undefined, '不掛載屬性')
            }
        })

        it('verifyPolling為async generator函數、已撤銷之Proxy, 或讀取即拋錯時, 建構即以固定訊息拋錯, 不殘留計時器、監聽與掛載屬性', function() {
            let cases = genBadFuns().map(([name, v]) => [name, { verifyPolling: v }])
            cases.push(['存取器拋錯', withThrowGetter({}, 'verifyPolling')])
            for (let [name, opt] of cases) {
                let ev = evem()
                let n0 = countTimeout()
                assert.throws(() => {
                    made.push(WServBroadcastServer(ev, opt))
                }, (err) => err.message === 'invalid opt.verifyPolling: must be a function', name) //契約: 不能作為回呼者與讀取拋錯者, 同非函數(訊息不含使用端之錯誤)
                assert.strict.equal(countTimeout(), n0, `${name}: 不殘留計時器`) //契約: 建構失敗時不留下計時器(R04)
                assert.strict.equal(ev.listenerCount('execute'), 0, `${name}: 不殘留監聽`) //契約: 建構失敗時不留下監聽(R04)
                assert.strict.equal(ev.clearBroadcast, undefined, `${name}: 不掛載屬性`) //契約: 先驗後配
            }
        })

        it('verifyPolling為sync generator函數或class時建構成功, 每次輪詢皆被拒絕且不建立狀態', async function() {
            let cases = [
                ['sync generator', function* () {
                    yield true
                }],
                ['class', class {}],
            ]
            for (let [name, hook] of cases) {
                let { srv, errs } = gen(hook)
                for (let i = 0; i < 2; i++) {
                    assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }), { reject: DENIED }, name) //契約: 結果恰為true才放行
                }
                assert.deepStrictEqual([srv.getMessages(), srv.getClients()], [{}, []], name) //契約: 拒絕不建立任何狀態
                assert.ok(await waitFor(() => errs.length === 2), name) //契約: 每次被拒絕各發一則
            }
        })

        it('未提供(undefined或null)且輸入不含__sysToken__時: 同步回應; data恆為{ clientId }, 輸入物件不被改動亦不交付', async function() {
            for (let opt of noHookOpts) {
                let { srv, enters } = genNoHook(opt)
                let input = { clientId: 'a', k: 1, nested: { v: 2 } }
                let h = syncPoll(srv, input)
                assert.deepStrictEqual(h.settled(), { resolve: [] }, JSON.stringify(opt)) //契約: 未提供時同步回應(不增加任何非同步)
                assert.ok(await waitFor(() => enters.length === 1))
                assert.deepStrictEqual(enters[0].data, { clientId: 'a' }) //契約: 交使用端之data恆為{ clientId }
                assert.deepStrictEqual(srv.getClients().map((v) => v.data), [{ clientId: 'a' }]) //契約: 在線身分之data恆為{ clientId }
                assert.deepStrictEqual(input, { clientId: 'a', k: 1, nested: { v: 2 } }) //契約: 不改動呼叫端傳入之原物件
            }
        })

        it('未提供(undefined或null)且輸入含__sysToken__時: 同步回應; 事件與在線身分之data恆為{ clientId }(該鍵之值為何皆同); 呼叫端原物件不被改動', async function() {
            let vals = [TOKEN, '', null, 123]
            for (let opt of noHookOpts) {
                for (let val of vals) {
                    let tag = `${JSON.stringify(opt)} 值${JSON.stringify(val)}`
                    let { srv, enters, leaves } = genNoHook(opt)
                    let input = { clientId: 'a', [KEY]: val, k: 1, nested: { v: 2 } }
                    let h = syncPoll(srv, input)
                    assert.deepStrictEqual(h.settled(), { resolve: [] }, `${tag}: 仍同步回應`) //契約: 未提供時同步回應
                    assert.ok(await waitFor(() => enters.length === 1), tag)
                    assert.deepStrictEqual(enters[0].data, { clientId: 'a' }, `${tag}: clientEnter之data`) //契約: 交使用端之data恆為{ clientId }
                    assert.deepStrictEqual(input, { clientId: 'a', [KEY]: val, k: 1, nested: { v: 2 } }, `${tag}: 呼叫端原物件不變`) //契約: 不得改動呼叫端傳入之原物件
                    assert.deepStrictEqual(srv.getClients().map((v) => v.data), [{ clientId: 'a' }], `${tag}: 在線身分之data`) //契約: 在線身分之data恆為{ clientId }

                    //第二輪(token輪替)與補發之clientLeave
                    let input2 = { clientId: 'a', [KEY]: 'tok-2', k: 2 }
                    syncPoll(srv, input2)
                    assert.ok(Object.hasOwn(input2, KEY), `${tag}: 第二輪原物件亦不被改動`)
                    srv.clearBroadcast()
                    assert.ok(await waitFor(() => leaves.length === 1), tag)
                    assert.deepStrictEqual(leaves[0], { clientId: 'a', data: { clientId: 'a' } }, `${tag}: clientLeave之data`) //契約: clientLeave之data恆為{ clientId }
                    assert.ok(!JSON.stringify({ enters, leaves }).includes('tok-'), `${tag}: 事件資料不得含token`) //契約: token不進入交使用端之事件資料
                }
            }
        })

        it('未提供鉤子且輸入含__sysToken__與循環參照時, data恰為{ clientId }, 呼叫端原物件不變', async function() {
            let { srv, enters } = genNoHook({})
            let input = { clientId: 'a', [KEY]: TOKEN }
            input.self = input
            syncPoll(srv, input)
            assert.ok(await waitFor(() => enters.length === 1))
            assert.deepStrictEqual(enters[0].data, { clientId: 'a' }) //契約: 交使用端之data恆為{ clientId }, 循環參照無從帶出token
            assert.ok(input[KEY] === TOKEN && input.self === input, '呼叫端之原物件不被改動') //契約: 不得改動呼叫端傳入之原物件
        })

        it('未提供鉤子且clientId不合(含__sysToken__)時, 仍只拒絕invalid clientId: 不發事件、不建立在線身分、不改動原物件', async function() {
            let { srv, ms, enters } = genNoHook({})
            let input = { clientId: '', [KEY]: TOKEN }
            let r = await pollRaw(srv, input)
            assert.deepStrictEqual(r, { reject: '[sys:polling] invalid clientId' }) //契約: clientId不是長度1至128之字串者拒絕(R02)
            await delay(30)
            assert.deepStrictEqual([ms, enters, srv.getClients()], [[], [], []]) //契約: 拒絕不發事件、不建立在線身分
            assert.ok(Object.hasOwn(input, KEY), '原物件不被改動')
        })

        it('與其後註冊且對[sys:polling]同步回應之監聽並存時: 未提供鉤子由本套件先結算, 提供鉤子則由該監聽先結算(回覆為非同步, 該監聽須略過[sys:polling])', async function() {
            let catchAll = (func, input, pm) => {
                pm.resolve({ state: 'error', msg: 'invalid token' })
            }
            let a = WServBroadcastServer(evem())
            made.push(a)
            a.on('execute', catchAll)
            assert.deepStrictEqual(await pollRaw(a, { clientId: 'a' }), { resolve: [] }) //契約: 未提供鉤子時同步回覆, 先於後註冊之監聽(現行行為)
            let { srv } = gen(() => true)
            srv.on('execute', catchAll)
            assert.deepStrictEqual(await pollRaw(srv, { clientId: 'a' }), { resolve: { state: 'error', msg: 'invalid token' } }) //契約: 提供鉤子時回覆為非同步, 後註冊且同步回應之監聽先結算(JSDoc 載明該監聽須略過[sys:polling])
        })

        it('停止後以同一事件物件重新建構(注入鉤子)可正常運作', async function() {
            let ev = evem()
            let s1 = WServBroadcastServer(ev, { verifyPolling: () => false })
            made.push(s1)
            assert.deepStrictEqual(await pollRaw(ev, { clientId: 'a' }), { reject: DENIED })
            s1.clearBroadcast()
            let s2 = WServBroadcastServer(ev, { verifyPolling: () => true })
            made.push(s2)
            assert.deepStrictEqual(await pollRaw(ev, { clientId: 'a' }), { resolve: [] }) //契約: 重建之新實體使用新鉤子
            s2.clearBroadcast()
        })

    })

})
