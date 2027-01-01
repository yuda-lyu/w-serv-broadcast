import assert from 'assert'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath, pathToFileURL } from 'url'
import { mock } from 'node:test'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { advance, countTimeout, delay, genConnector, recordClient } from './tools/helpers.mjs'
import { genTracer } from './tools/tracer.mjs'
import './tools/monoFollowDate.mjs'


//本檔對應之契約(WServBroadcastClient之JSDoc, opt.timePolling與opt.onTrace之start/tick):
//建構完成後立即輪詢一次(於建構子回傳之後之計時器階段發出, new之後才掛上之監聽仍收得到首輪之事件, onTrace之start先於首輪),
//其後依timePolling之週期(由建構起算)輪詢; 首輪與週期輪詢不重入; 首輪發出前即呼叫clearBroadcast者不發出任何輪詢


//nextMacro, 讓出至其後之計時器階段: 先於本呼叫排定之setTimeout(…, 0)皆已觸發(同延遲之計時器依排定順序觸發, 非以經過時間同步)
let nextMacro = () => new Promise((resolve) => setTimeout(resolve, 0))

//flush, 讓出已排入之微任務(含promise鏈), 不經計時器(假時鐘下亦可用)
let flush = () => new Promise((resolve) => setImmediate(resolve))


let fd = path.dirname(fileURLToPath(import.meta.url))
let urlSrc = pathToFileURL(path.join(fd, '..', 'src', 'WServBroadcastClient.mjs')).href
let urlEvem = import.meta.resolve('wsemi/src/evem.mjs')

//runWarnChild, 於全新子行程建構前端並完成首輪, 回傳期間之執行環境警告名稱; 須用子行程: Node對負值延遲之警告每行程只發一次, 本行程已建構過之前端會先耗掉它
let runWarnChild = () => new Promise((resolve) => {
    let code = `
let { default: WServBroadcastClient } = await import(${JSON.stringify(urlSrc)})
let { default: evem } = await import(${JSON.stringify(urlEvem)})
let warns = []
process.on('warning', (w) => warns.push(w.name))
setTimeout(() => process.exit(3), 15000).unref() //保底: 首輪不發出時結束子行程(其輪詢計時器使行程不自行結束)
let ev = evem()
ev.execute = () => Promise.resolve([])
let cli = WServBroadcastClient(ev, {
    timePolling: 60000,
    onTrace: (e) => {
        if (e.type === 'result') {
            cli.clearBroadcast()
            process.stdout.write('RESULT:' + JSON.stringify(warns) + '\\n') //warning事件經process.nextTick發出, 必先於首輪計時器之回調
        }
    },
})
`
    let cp = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let o = ''
    let e = ''
    cp.stdout.on('data', (b) => {
        o += b
    })
    cp.stderr.on('data', (b) => {
        e += b
    })
    cp.on('close', (exitCode) => {
        let line = o.split(/\r?\n/).find((l) => l.startsWith('RESULT:'))
        resolve({ exitCode, warns: line ? JSON.parse(line.slice(7)) : null, stderr: e.slice(0, 500) })
    })
})


describe('client first poll', function() {

    it('建構後立即發出首輪, 不等滿timePolling: 週期60秒時首輪即openOnce, new之後才掛上之監聽收得到, 事件順序start、tick、request、result', async function() {
        let tr = genTracer({ msCap: 3000 }) //msCap只防懸置: 修前之首輪於60秒後才發出, 此處以逾時失敗
        let cli = WServBroadcastClient(genConnector(() => Promise.resolve([])), { timePolling: 60000, onTrace: tr.onTrace })
        try {
            let rec = recordClient(cli)
            await tr.wait({ type: 'deliver', name: 'open' })
            assert.deepStrictEqual(rec.seq(), ['openOnce', 'open']) //契約: new之後才掛上之監聽收到首輪之openOnce與open
            assert.deepStrictEqual(tr.events.slice(0, 4).map((e) => ({ ...e })), [
                { type: 'start', ms: 60000 },
                { type: 'tick', n: 1, skipped: false },
                { type: 'request', n: 1, token: false },
                { type: 'result', n: 1, ok: true, reason: 'ok', msgs: 0 },
            ]) //契約: start先於首輪, 首輪之事件順序與欄位同週期輪詢
        }
        finally {
            cli.clearBroadcast()
        }
    })

    it('首輪不在建構子內同步發出: new回傳當下尚未呼叫execute, 其後之計時器階段即發出', async function() {
        let conn = genConnector(() => Promise.resolve([]))
        let cli = WServBroadcastClient(conn, { timePolling: 60000 })
        try {
            let nAtReturn = conn.nExec
            await nextMacro()
            assert.strictEqual(nAtReturn, 0) //契約: 首輪於建構子回傳之後才發出
            assert.strictEqual(conn.nExec, 1) //契約: 其後之計時器階段即發出首輪(不等滿timePolling)
        }
        finally {
            cli.clearBroadcast()
        }
    })

    it('首輪之後各輪依timePolling由建構起算之週期發出, 首輪不改變其後各輪之時點', async function() {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }) //輪詢週期本身即規格, 以假時鐘逐毫秒推進
        let cli = null
        try {
            let ms = 0
            let at = [] //各次execute發生之毫秒
            cli = WServBroadcastClient(genConnector(() => {
                at.push(ms)
                return Promise.resolve([])
            }), { timePolling: 1000 })
            for (let i = 0; i < 3000; i++) {
                ms++
                advance(1)
                await flush() //待該輪結算(execIng解除), 否則下一輪被略過
            }
            assert.deepStrictEqual(at, [1, 1000, 2000, 3000]) //契約: 首輪立即(1ms), 其後每1000ms一輪
        }
        finally {
            if (cli !== null) {
                cli.clearBroadcast()
            }
            mock.timers.reset()
        }
    })

    it('首輪在途時週期到達即略過(不重入), 首輪結算後才有第2輪', async function() {
        let tr = genTracer()
        let release = null
        let conn = genConnector((n) => {
            if (n === 1) {
                return new Promise((resolve) => {
                    release = () => resolve([])
                })
            }
            return Promise.resolve([])
        })
        let cli = WServBroadcastClient(conn, { timePolling: 20, onTrace: tr.onTrace })
        try {
            await tr.wait({ type: 'tick', skipped: true }, 2) //首輪在途, 週期到達2次皆略過
            assert.strictEqual(conn.nExec, 1) //契約: 同一時間至多一個在途
            assert.strictEqual(tr.of({ type: 'tick', skipped: true })[0].n, 1) //契約: 略過者帶在途之首輪輪數
            release()
            await tr.wait({ type: 'request', n: 2 })
            assert.strictEqual(tr.count({ type: 'request', n: 1 }), 1) //契約: 首輪只發出一次
        }
        finally {
            cli.clearBroadcast()
        }
    })

    it('首輪發出前即clearBroadcast(new回傳後同步、或onTrace之start回調內): 不發出任何輪詢、不殘留計時器、不派發事件', async function() {
        await delay(5) //async測試開頭同步量計時器數會少1(sgud/exp/experience_01_21.md E10), 先讓出再量基準
        for (let inStart of [false, true]) {
            let tr = genTracer()
            let conn = genConnector(() => Promise.resolve([]))
            let n0 = countTimeout()
            let onTrace = (e) => {
                tr.onTrace(e)
                if (inStart && e.type === 'start') {
                    conn.clearBroadcast()
                }
            }
            let cli = WServBroadcastClient(conn, { timePolling: 60000, onTrace })
            let rec = recordClient(cli)
            if (!inStart) {
                cli.clearBroadcast()
            }
            let nAfterClear = countTimeout()
            await nextMacro()
            await nextMacro()
            assert.ok(nAfterClear <= n0, `inStart=${inStart}: 停止後不持有計時器(${nAfterClear} > ${n0})`) //契約: clearBroadcast清除尚未觸發之首輪計時器(以<=比較: 他案之暫時計時器可能於期間到期)
            assert.strictEqual(conn.nExec, 0, `inStart=${inStart}`) //契約: 停止後不再發出輪詢(含尚未發出之首輪)
            assert.deepStrictEqual(tr.events.map((e) => e.type), ['start', 'stop'], `inStart=${inStart}`) //契約: 只有start與stop, 無tick、request
            assert.deepStrictEqual(rec.list, [], `inStart=${inStart}`) //契約: 停止後不派發本套件之事件
        }
    })

    it('建構與首輪不使執行環境發出計時器警告(例如負值延遲之TimeoutNegativeWarning)', async function() {
        let r = await runWarnChild()
        assert.ok(r.warns !== null, `子行程未輸出結果(exit=${r.exitCode}): ${r.stderr}`)
        assert.deepStrictEqual(r.warns, []) //契約: 本套件之計時器不使使用端行程印出執行環境警告
    })

})
