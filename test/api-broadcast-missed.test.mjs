import assert from 'assert/strict'
import net from 'net'
import WConverhpServer from 'w-conver-hapi/src/WConverhpServer.mjs'
import WConverhpClient from 'w-conver-hapi/src/WConverhpClient.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { waitFor, recordClient, getFreePort } from './tools/helpers.mjs'
import { waitServerReady } from './tools/serverReady.mjs'


//本檔以真WConverhpServer/WConverhpClient經HTTP(每案以listen(0)取空埠, 各案循序)驗證前端由missed事件得知廣播可能遺失, 對應之契約(兩端JSDoc與README):
//伺服端已處理輪詢而回覆於途中遺失者, 前端發出missed恰一次, 其後之廣播照收; 通訊物件自行重試而成功者, 不發出error與open;
//告知之回覆亦遺失者, 仍恰一次; 伺服端於同一埠重建者, 各前端各發出一次


//startServer, 真WConverhpServer + 本套件伺服端, 待其啟動; 啟動失敗時拋錯, 使該案失敗而非以錯誤之前提通過
let startServer = async (port) => {
    let errs = []
    let srv = new WConverhpServer({ port, apiName: 'api', verifyConn: () => true })
    srv.on('error', (e) => {
        errs.push(String(e))
    })
    srv = new WServBroadcastServer(srv, { funLog: () => {} })
    await waitServerReady(srv, () => errs.find((s) => s.includes('start server error')))
    return srv
}

//stopServer
let stopServer = async (srv) => {
    srv.clearBroadcast()
    await srv.stop()
}

//genClient, 真WConverhpClient + 本套件前端
let genClient = (port, clientId, opt = {}) => {
    let cli = new WConverhpClient({ url: `http://127.0.0.1:${port}`, apiName: 'api', ...opt })
    cli.clientId = clientId
    cli = new WServBroadcastClient(cli, { timePolling: 100 })
    return { cli, rec: recordClient(cli) }
}

//startRelay, TCP轉送器; 上游之回應資料到達時, isCut()為true者即切斷兩端(伺服端已處理完該次輪詢, 回應不送達前端)
let startRelay = async (portServer, isCut) => {
    let socks = new Set()
    let port = await getFreePort()
    let relay = net.createServer((a) => {
        let b = net.connect(portServer, '127.0.0.1')
        let end = () => {
            a.destroy()
            b.destroy()
        }
        for (let s of [a, b]) {
            socks.add(s)
            s.on('error', end)
            s.on('close', () => {
                socks.delete(s)
                end()
            })
        }
        a.on('data', (d) => {
            b.write(d)
        })
        b.on('data', (d) => {
            if (isCut()) {
                end()
                return
            }
            a.write(d)
        })
    })
    await new Promise((resolve, reject) => {
        relay.once('error', reject)
        relay.listen(port, '127.0.0.1', resolve)
    })
    let stop = async () => {
        socks.forEach((s) => s.destroy())
        await new Promise((resolve) => relay.close(resolve))
    }
    return { port, stop }
}


describe('api broadcast missed', function() {

    for (let nCut of [1, 2]) {
        it(`伺服端已取出廣播而回應於途中切斷${nCut}次: 發出missed恰一次, 其後之廣播照收, 不發出error與open`, async function() {
            let port = await getFreePort()
            let srv = await startServer(port)
            let left = 0 //尚待切斷之回應數
            let cuts = 0
            let relay = null
            let c = null
            try {
                //切斷之時點: m2已自佇列取出(含m2之回應, 或其重試之回應)才切, 與m2同時在途之前一次回應不切
                relay = await startRelay(port, () => {
                    if (left === 0 || srv.getMessages()['cid-1'].length > 0) {
                        return false
                    }
                    left--
                    cuts++
                    return true
                })
                c = genClient(relay.port, 'cid-1')
                assert.ok(await waitFor(() => c.rec.count('open') === 1), '前置: 應連上')
                srv.broadcast('m1')
                assert.ok(await waitFor(() => c.rec.count('broadcast') === 1), '前置: 應收到m1')
                left = nCut
                srv.broadcast('m2')
                assert.ok(await waitFor(() => c.rec.count('missed') >= 1), `應發出missed, 實得: ${JSON.stringify(c.rec.list)}`) //契約: 前端得知廣播可能遺失
                assert.equal(cuts, nCut, '前置: 應已切斷指定次數')
                for (let m of ['m3', 'm4']) {
                    srv.broadcast(m)
                    assert.ok(await waitFor(() => c.rec.of('broadcast').includes(m)), `應收到${m}, 實得: ${JSON.stringify(c.rec.list)}`) //契約: 其後之廣播照收
                }
                assert.deepEqual(c.rec.list.map((v) => [v.ev, ...v.args]), [
                    ['openOnce'],
                    ['open'],
                    ['broadcast', 'm1'],
                    ['missed'], //契約: 恰一次, 不帶參數; 通訊物件自行重試而成功, 故不發出error與open
                    ['broadcast', 'm3'],
                    ['broadcast', 'm4'],
                ])
            }
            finally {
                if (c !== null) {
                    c.cli.clearBroadcast()
                }
                if (relay !== null) {
                    await relay.stop()
                }
                await stopServer(srv)
            }
        })
    }

    it('伺服端於同一埠重建: 兩個前端各發出missed恰一次, 其後之廣播照收', async function() {
        let port = await getFreePort()
        let srv = await startServer(port)
        let cs = []
        try {
            cs.push(genClient(port, 'cid-a', { retryMain: 0 })) //不自行重試者: 期間各輪失敗
            cs.push(genClient(port, 'cid-b')) //自行重試者
            for (let c of cs) {
                assert.ok(await waitFor(() => c.rec.count('open') === 1), '前置: 應連上')
            }
            let s = srv
            srv = null
            await stopServer(s)
            assert.ok(await waitFor(() => cs[0].rec.count('error') >= 1), '前置: 停止期間應輪詢失敗')
            srv = await startServer(port)
            for (let c of cs) {
                assert.ok(await waitFor(() => c.rec.count('missed') >= 1), `應發出missed, 實得: ${JSON.stringify(c.rec.list)}`) //契約: 伺服端重建者前端得知
            }
            for (let m of ['m1', 'm2']) {
                srv.broadcast(m)
                for (let c of cs) {
                    assert.ok(await waitFor(() => c.rec.of('broadcast').includes(m)), `應收到${m}, 實得: ${JSON.stringify(c.rec.list)}`) //契約: 其後之廣播照收
                }
            }
            for (let c of cs) {
                assert.equal(c.rec.count('missed'), 1, JSON.stringify(c.rec.list)) //契約: 各前端恰一次
                assert.deepEqual(c.rec.of('broadcast'), ['m1', 'm2'])
                assert.equal(c.rec.count('openOnce'), 1)
            }
        }
        finally {
            cs.forEach((c) => {
                c.cli.clearBroadcast()
            })
            if (srv !== null) {
                await stopServer(srv)
            }
        }
    })

})
