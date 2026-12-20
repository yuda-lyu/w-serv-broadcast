// import fs from 'fs'
import assert from 'assert'
// import _ from 'lodash-es'
import w from 'wsemi'
import WConverhpServer from 'w-conver-hapi/src/WConverhpServer.mjs'
import WConverhpClient from 'w-conver-hapi/src/WConverhpClient.mjs'
import WServBroadcastServer from '../src/WServBroadcastServer.mjs'
import WServBroadcastClient from '../src/WServBroadcastClient.mjs'
import { getFreePort } from './tools/helpers.mjs'
import { waitServerReady } from './tools/serverReady.mjs'


describe('broadcast', function() {

    let msAll = []

    //runServer, 回傳{ srv, errs }, errs供啟動失敗(埠被占用等, WConverhpServer只發error事件)之判定
    let runServer = (port) => {

        let ms = []
        let errs = []

        let opt = {
            port,
            apiName: 'api',
            pathStaticFiles: '.', //要存取專案資料夾下web.html, 故不能給dist
            verifyConn: () => {
                return true
            },
        }

        //instWConverClient
        let instWConverServer = new WConverhpServer(opt)

        //instWConverServer
        instWConverServer = new WServBroadcastServer(instWConverServer)

        //啟動後要等client連入才有辦法收broadcast, 故須延遲觸發
        setTimeout(() => {

            let n = 0
            let t = setInterval(() => {
                n++
                instWConverServer.broadcast(`n=${n}`)
                // console.log('broadcast n', n)
                ms.push({ broadcast: n })
                if (n >= 5) {
                    clearInterval(t)
                }
            }, 1500) //預計5*1500=7500結束, 加上延遲啟動為10500

            //broadcast給前端還需要時間處理, 故不能於滿足條件n就stop
            setTimeout(() => {
                instWConverServer.clearBroadcast()
                instWConverServer.stop()
                // console.log('ms', ms)
                msAll.push({ server: ms })
            }, 14500) //broadcast結束為10500, server預計14500結束, 估計於12500時讓client中止, server加上延遲啟動結束為17500

        }, 3000)

        instWConverServer.on('clientEnter', function(clientId, data) {
            // console.log(`Server[port:${opt.port}]: clientEnter`, clientId, data)
        })
        instWConverServer.on('clientLeave', function(clientId, data) {
            // console.log(`Server[port:${opt.port}]: clientLeave`, clientId, data)
        })
        instWConverServer.on('clientChange', function(numClients) {
            // console.log(`Server[port:${opt.port}]: clientChange`, numClients)
        })
        instWConverServer.on('error', function(err) {
            // console.log(`Server[port:${opt.port}]: error`, err)
            errs.push(String(err))
        })
        instWConverServer.on('handler', function(data) {
            // console.log(`Server[port:${opt.port}]: handler`, data)
        })

        return { srv: instWConverServer, errs }
    }

    let runClient = (port) => {

        let ms = []

        let opt = {
            url: `http://localhost:${port}`,
            apiName: 'api',
        }

        //instWConverClient
        let instWConverClient = new WConverhpClient(opt)

        //instWConverClient
        instWConverClient = new WServBroadcastClient(instWConverClient)

        instWConverClient.on('broadcast', function(data) {
            // console.log(`broadcast`, data)
            ms.push({ receive: data })
        })
        instWConverClient.on('openOnce', function() {
            // console.log(`openOnce`)
            ms.push({ event: 'openOnce' })
        })
        instWConverClient.on('open', function() {
            // console.log(`open`)
            ms.push({ event: 'open' })
        })
        instWConverClient.on('error', function() {
            // console.log(`error`, err)
        })

        setTimeout(() => {
            instWConverClient.clearBroadcast()
            // console.log('ms', ms)
            msAll.push({ client: ms })
        }, 12500) //client須先結束, 照規劃於12500時client中止

    }

    let run = async () => {
        let port = await getFreePort() //空埠, 不用固定埠(開發伺服器常用之8080等)
        let pm = w.genPm()
        let { srv, errs } = runServer(port)
        await waitServerReady(srv, `http://localhost:${port}`, () => errs.find((s) => s.includes('start server error'))) //前端建構後即輪詢, 須待伺服器可服務
        runClient(port)
        setTimeout(() => {
            // console.log('msAll', JSON.stringify(msAll))
            // fs.writeFileSync('./test_broadcast.json', JSON.stringify(msAll), 'utf8')
            pm.resolve(msAll)
        }, 20000) //server結束為17500, 整體結束再加上等待延遲故給20000
        return pm
    }

    let res = `[{"client":[{"event":"openOnce"},{"event":"open"},{"receive":"n=1"},{"receive":"n=2"},{"receive":"n=3"},{"receive":"n=4"},{"receive":"n=5"}]},{"server":[{"broadcast":1},{"broadcast":2},{"broadcast":3},{"broadcast":4},{"broadcast":5}]}]`
    it(`should return ${res} when test`, async function() {
        let r = await run()
        r = JSON.stringify(r)
        let rr = res
        assert.strict.deepEqual(r, rr)
    })

})
