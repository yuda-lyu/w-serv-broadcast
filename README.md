# w-serv-broadcast
An operator for data control and broadcast between nodejs and browser.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-serv-broadcast.svg?style=flat)](https://npmjs.org/package/w-serv-broadcast) 
[![license](https://img.shields.io/npm/l/w-serv-broadcast.svg?style=flat)](https://npmjs.org/package/w-serv-broadcast) 
[![npm download](https://img.shields.io/npm/dt/w-serv-broadcast.svg)](https://npmjs.org/package/w-serv-broadcast) 
[![npm download](https://img.shields.io/npm/dm/w-serv-broadcast.svg)](https://npmjs.org/package/w-serv-broadcast)
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-serv-broadcast.svg)](https://www.jsdelivr.com/package/npm/w-serv-broadcast)

## 定位
伺服端向前端(瀏覽器或Node.js)廣播資料與偵測在線之工具

## 何時用 / 不適用
- 適用:
  - 伺服端要把資料主動送給目前在線之全部前端(`broadcast`),通訊層沿用既有之通訊物件(例如 `w-conver-hapi`),前端以輪詢取回(建構後立即輪詢一次,其後預設每2秒)
  - 伺服端要掌握前端之上線與離線(`clientEnter`、`clientLeave`、`clientChange`)
- 不適用:
  - 須保證送達或保存訊息:每則廣播至多送達一次,前端逾10秒未輪詢成功即判為離線,尚未取回者丟棄
  - 由前端呼叫伺服端函數、上傳或下載檔案:用 `w-conver-hapi`
  - 需要長連線之即時推播:用 `w-conver-ws` 或 `w-conver-socketio`
  - 資料表有變更時把表資料同步給前端:用 `w-serv-webdata`(只需資料表之更新同步、傳輸與取資料自行接線者用 `w-sync-webdata`)
  - 由套件代為驗證身分:本套件只呼叫使用端注入之 `verifyPolling`,未注入時任何通過通訊層者皆收得到廣播

## API 一覽
<!-- wpt:api:start files=WServBroadcastServer.mjs,WServBroadcastClient.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WServBroadcastServer | instWConverServer, [opt], [opt.debug], [opt.verifyPolling], [opt.checkTimeoutMs], [opt.maxClients], [opt.onTrace], [opt.logDetail], [opt.funLog] | 伺服器端之資料控制與廣播器 |
| WServBroadcastClient | instWConverClient, [opt], [opt.debug], [opt.timePolling], [opt.getToken], [opt.tokenTimeoutMs], [opt.onTrace], [opt.logDetail], [opt.funLog] | 瀏覽器端之資料控制與廣播器 |

<!-- wpt:api:end -->

## Parts
`w-serv-broadcast` includes 2 parts: 
* `w-serv-broadcast-server`: for nodejs server
* `w-serv-broadcast-client`: for nodejs and browser client

## Identity verification (polling)
`w-serv-broadcast` does **not** verify identity (token). The server only calls the verification hook injected by the user; when no hook is injected, anyone who passes the transport layer (e.g. `verifyConn` of `w-conver-hapi`) can poll, i.e. receive all later broadcasts (including whatever the deployer passes to `broadcast()`), and create an online identity and a message queue per `clientId`. The default is therefore "allow", and the server prints one warning at startup when no hook is given (see "Diagnostic output").

* Server `new WServBroadcastServer(instWConverServer, { verifyPolling })`: `verifyPolling(input)` (sync or async) is called on every `[sys:polling]` **before any side effect** (queue, online identity, message retrieval, `clientEnter`). It receives a copy of the polling input (`clientId`, `mark` (see "Missed broadcasts (`missed`)"), the token under the fixed key `__sysToken__`, and any user fields). Only a strict `true` (or a promise / thenable resolving to `true`) lets the poll through; any other value, a throw, a reject or a timeout is a denial: the poll is rejected with the fixed message `[sys:polling] permission denied`, no state is created, and an `error` event `{ msg, err }` is emitted for auditing (`msg` is `[sys:polling] permission denied` with the returned value as `err`, `[sys:polling] verifyPolling error` when the hook itself threw/rejected, or `[sys:polling] verifyPolling (timeout) error` when it did not settle in time). The hook must settle within `checkTimeoutMs` (default 10000 ms); a result that arrives later is discarded. A hook that blocks synchronously cannot be interrupted, so the time limit does not apply to it. The package keeps only the `clientId` of a poll: the `data` of `clientEnter` / `clientLeave` and of `getClients()` is always `{ clientId }`, with or without a hook. If you need other fields, take them inside `verifyPolling` and keep them yourself.
* Client `new WServBroadcastClient(instWConverClient, { getToken })`: `getToken()` (sync or async) is called before every poll and its result is sent under `__sysToken__` as a string (a finite number becomes its text, any other non-string becomes `''`, and with `opt.debug: true` an unusable value is hinted once; `undefined` and `null` mean "no token yet" and are not hinted; for the first poll, which is sent right after construction, an async `getToken` is awaited first and nothing is sent meanwhile); when it throws, rejects or reaches the time limit, that round is reported as `{ msg: '[sys:polling] error', err }` and nothing is sent. Without `getToken` the polling input is exactly `{ clientId, mark }`. **`getToken` has a time limit**, `opt.tokenTimeoutMs` (default 10000 ms): when it is reached, `err` is an `Error` with the fixed message `getToken timeout`, a token that arrives later is not sent, and the next round calls `getToken` again (the earlier call may still be running). You may return the same pending promise in every round, for example one that settles when the user signs in: the client waits on it only once, however many rounds pass. Nothing is polled while the token is pending, so a `getToken` that takes 10 seconds or more makes the server see the client go offline. A `getToken` that blocks synchronously cannot be interrupted, so the time limit does not apply to it.
* The hook must validate the token completely (valid token, user exists and is enabled, deployer authorization), decide whether an empty identity is allowed, and check that `clientId` belongs to that identity (a `clientId` is chosen by the client and must be unique, otherwise clients take each other's messages).
* If the hook binds a `clientId` to an identity:
  * Check the binding and set it **synchronously after the last `await` of the hook**, then return `true`. When something is awaited after the check, the binding may have changed meanwhile.
  * A `true` of the hook does not always let the poll through: it may arrive after `checkTimeoutMs`, `maxClients` may be reached, the server may be stopped, or the `clientId` may have been re-entered meanwhile (see "Going offline (clientLeave)"). There is then no `clientEnter` and no `clientLeave` for it, so a binding that is released only by `clientLeave` may stay; clean up your bindings by other means as well.
  * When `clientLeave` arrives, the `clientId` may already be online again. Release the binding only when `hasClient(clientId)` is `false`.
* When the server is stopped with `clearBroadcast`, polls whose verification is still pending are rejected at once with `[sys:polling] stopped`; the later result of the hook is discarded, no state is created and no event is emitted. A token travels with every poll in plain text: use HTTPS.

```alias
//server
instWConverServer = new WServBroadcastServer(instWConverServer, {
    verifyPolling: async (input) => {
        let userId = await getUserIdByToken(input.__sysToken__) //your own complete verification
        return userId !== '' && ownsClientId(userId, input.clientId)
    },
})

//client
instWConverClient = new WServBroadcastClient(instWConverClient, {
    getToken: () => localStorage.getItem('token'),
})
```

## Limits
The clients that are online and their queues are limited as follows. A poll over a limit is rejected with a fixed message and creates no state; clients already online are not affected.

| Item | Limit | Over the limit |
| --- | --- | --- |
| Length of `clientId` | 1 to 128 UTF-16 code units (fixed) | rejected with `[sys:polling] invalid clientId`, no event. The client generates a random `clientId` when the one of the communication object is not valid (reported once when `opt.debug` is `true`) |
| Length of the token (`__sysToken__`, when it is a string) | 16384 UTF-16 code units (fixed) | rejected with `[sys:polling] invalid token`, no event, the hook is not called |
| Clients online at the same time | `opt.maxClients`, an integer from 1 to 2147483647, default 10000 | a new `clientId` is rejected with `[sys:polling] too many clients`; the place is free again when a client goes offline. Only clients that passed the verification are counted |
| Time of one `verifyPolling` call | `opt.checkTimeoutMs`, an integer (ms) from 1 to 2147483647, default 10000 | denied, see "Identity verification (polling)" |
| Time of one `getToken` call (client) | `opt.tokenTimeoutMs`, an integer (ms) from 1 to 2147483647, default 10000 | that round of the client fails and nothing is sent, see "Identity verification (polling)" |

A length is the `length` of the JavaScript string, which counts UTF-16 code units: most emoji and some rare Chinese characters count as 2 or more. A `clientId` of 64 `🚀` has the length 128 and is valid, one of 65 is not. The report of `opt.debug` says `characters` for the same length.

Polls rejected because of `maxClients` are not reported one by one: the server emits one `error` event `{ msg: '[sys:polling] too many clients', err: { maxClients, rejected } }`, where `rejected` is the number of polls rejected since the last report. The first one is emitted within about 1 second, the following ones at least 60 seconds apart. An invalid `maxClients`, `checkTimeoutMs` or `tokenTimeoutMs` falls back to its default. The number of queued broadcasts per client has no limit of its own: a queue holds only the broadcasts made since the last poll of a client that is still online, and how many there are depends on your calls of `broadcast()`.

**The number of polls waiting for `verifyPolling` has no limit.** They do not count for `maxClients`, and each one keeps a copy of its input for at most `checkTimeoutMs`, so a larger `checkTimeoutMs` keeps more of them at the same time. Limit how many arrive and how large they are in the transport layer (rate limit, maximum message size).

## What can be broadcast
The data given to `broadcast(data)` must be representable as JSON; binary values (`Buffer`, typed arrays, `ArrayBuffer`) can also be sent when the communication object supports them, as `w-conver-hapi` does (from its version 2.1.92 on, every kind arrives as the same kind; the server and the clients must both use it).

* `undefined` arrives as `null`, also for a client in the same process.
* The holes of an array are not kept: they become ordinary elements (`null` after JSON).
* `broadcast()` copies the data when it is called, so changing the object afterwards does not affect what is sent. Data that cannot be copied, for example an object nested thousands of levels deep, makes `broadcast()` throw `invalid data: must be a value that can be copied`, with the original error in `cause`. Nothing of that call enters a queue, and the other broadcasts are not affected.
* `getMessages()` returns copies too, and throws the same error when a copy fails. The queues do not change.

## Going offline (clientLeave)
A client is detected as offline when it has not polled successfully for 10 seconds. On detecting it the server **first deletes that `clientId`'s queue and its unretrieved broadcasts, and only then emits `clientLeave` and `clientChange`** (the events are dispatched about 1 ms later). So when `clientLeave` is emitted the broadcasts made before going offline are no longer in any queue (`getMessages()` no longer has the old queue), and anyone who polls with the same `clientId` afterwards (including inside the `clientLeave` listener) gets a new, empty queue and never the broadcasts left behind before going offline; broadcasts made after going offline but before that new poll do not go into the old queue either. It is therefore safe to release the binding between a `clientId` and an identity inside `clientLeave`, provided that `hasClient(clientId)` is `false` at that moment (see the notes). Broadcasts that were not retrieved before going offline are discarded (delivery is at most once); when that client polls again, it is told so by its `missed` event.

`hasClient(clientId)` of the server object returns whether that `clientId` is online now, as a boolean. It copies nothing, unlike `getClients()`. It is based on the same data as the count for `maxClients`, so it is already `true` before `clientEnter` is dispatched. Inside an `onTrace` callback it agrees with `getClients()` as well: in the `leave` one the client that went offline is already gone from both. It is `false` for a value that is not a valid `clientId` and after the server is stopped, and never throws.

Notes: if the same `clientId` polls again within that ~1 ms between the detection and the dispatch of `clientLeave`, `getMessages()` shows the new queue of that re-entry (it only holds broadcasts made after going offline) and `hasClient(clientId)` is `true`. With `verifyPolling`, a poll may still be waiting for the hook when its client goes offline. If nobody has polled successfully with that `clientId` since, it is let through as usual and gets a new, empty queue. If the `clientId` is online again by then, it may belong to someone else, so the older poll is rejected with `[sys:polling] permission denied` even though the hook returned `true`: it takes no messages, does not extend the online time, and an `error` event `{ msg: '[sys:polling] permission denied', err: 'clientId re-entered during verification' }` is emitted. The next poll of that client is handled as usual. When the server is stopped with `clearBroadcast`, the `clientLeave` re-emitted for every client already entered is also emitted after the queues are cleared. A stopped server serves no more polls: those whose verification is pending at that moment, and one that is being dispatched while a listener stops the server, are rejected with `[sys:polling] stopped`; later ones are no longer handled by this package.

After `clearBroadcast()` you can construct a new server on the same communication object right away. The `clientLeave` and `clientChange` events of the old server that are not delivered yet are emitted first, inside the constructor, in the same order and once each; only then the new server starts to work. So listeners that you add after `new WServBroadcastServer(...)` never get events of the old server, and listeners that were already there get them before the constructor returns.

## Missed broadcasts (`missed`)
Every broadcast is delivered at most once. A client loses broadcasts when:

* it has not polled successfully for 10 seconds: the server treats it as offline and deletes its queue;
* the server is restarted: the queues are gone;
* a reply is lost on the way: the server has already taken the broadcasts out of the queue, but the connection breaks, or the client stops waiting, before the client gets them.

The lost broadcasts are not sent again. The client learns about it from its **`missed` event** (no arguments), emitted once polling works again: broadcasts **may** have been lost. It is also emitted when nothing was broadcast meanwhile, because the server can no longer know. When one reply causes several events, the order is `openOnce`, `open`, `missed`, `broadcast`.

If you keep a state up to date with broadcasts, get the complete state on `openOnce` and again on every `missed`:

```alias
let reload = async () => {
    //get the complete state from your server
}
instWConverClient.on('openOnce', reload) //first connection
instWConverClient.on('missed', reload) //broadcasts may have been lost
instWConverClient.on('broadcast', (data) => {
    //apply the change
})
```

* You do not need to do it on `open` as well. `open` is emitted again after every failed poll, including those that lost nothing. It is not emitted when the communication object retries by itself and succeeds (`w-conver-hapi` does), although a reply may have been lost.
* `missed` is not emitted for the first connection. Broadcasts lost before `openOnce` are covered by the state you get on `openOnce`.
* After `clearBroadcast()` it is no longer emitted.
* The queue and its mark are kept in the memory of one server process. With several server processes, always send the polls of one client to the same process (sticky sessions). Otherwise `missed` is emitted every time the client reaches another process, even when nothing was lost.

How it works: every poll carries `mark`, the last mark the server told this client (`''` when there is none yet). The server has one mark per queue, made of a random id created with the queue and the number of batches taken from it, and compares the two on every poll before it takes the messages. When the client does not have the current mark, the first item of the reply is `{ mode: 'mark', data: { mark, missed } }`, and it is repeated on the following polls until the client has it, so `missed` is not lost with a lost reply. The server only compares the `mark` of a client; it does not keep it or write it to events and logs. A `mark` proves no identity, do not use it in `verifyPolling`.

Both sides must have this version. With an earlier version on either side broadcasts work as before, without `missed`. When the server of a connected client is replaced by one with this version, the client emits `missed` once.

## Observation callback (`opt.onTrace`)
Both `new WServBroadcastServer(inst, { onTrace })` and `new WServBroadcastClient(inst, { onTrace })` accept an optional callback that is called synchronously, at the moment an internal event happens and after the state has changed, with one frozen object `{ type, ... }` (all other fields are primitive values; there is never a field named `type` besides the event type). It exists so that tests and diagnostics can synchronize on **events instead of waiting for milliseconds**: the polling timer, the online detection and the 1 ms event dispatch are all driven by timers, and "wait N ms then assert" is unstable under load. The callback is called without a receiver; a throw or a rejected promise it returns is ignored and never affects the package; its return value is not used. When `onTrace` is missing or is not a function nothing is built or called (behavior, timing and cost are the same as before); a value that is not a function is reported once when `opt.debug` is `true`. After `clearBroadcast()` no more events are reported, except the dispatches that were already in progress when it was called and, on the server, the re-emitted `clientLeave` / `clientChange` events.

Client events: `start` (`ms`: polling interval), `tick` (`n`, `skipped`: every poll timer fire, including the one right after construction; `skipped` when the previous poll is still in flight), `request` (`n`, `token`: a boolean, whether the input of this poll carries a token, i.e. whether `getToken` is provided; the token value itself is never included), `result` (`n`, `ok`, `reason` of `'ok'` / `'invalid'` / `'error'`, `msgs` for `'ok'`: the number of messages in the reply, without the item that tells the mark), `emit` / `deliver` / `report` (see below), `stop` (`inflight`: whether a poll was in progress, i.e. started and not yet settled, including one that has not been sent yet, for example while `getToken` is pending).

Use the callback only to observe: do not construct or stop a server or client inside it. When `clearBroadcast()` is called there anyway, the state stays consistent. On the client, calling it inside the `tick` or `request` callback means that round is not sent: `getToken` is not called (`tick`) and the `execute` of the communication object is not called (`tick` and `request`), and after the `stop` event nothing more is reported. The same holds when `clearBroadcast()` is called inside the `execute` of the communication object: that round reports no `result` and emits no `error`, however `execute` ends.

Server events: `alive` (`evType` of the underlying online detection: `'enter'` / `'leave'` with `key` and `now`, `'tick'` with `size`, `'stop'`), `prune` (`queues`, `removed`: every 1 s queue pruning), `emit` / `deliver` / `report` (see below), `stop` (`final`: number of clients that get a re-emitted `clientLeave`).

Dispatch events (both sides): `emit` (`name`, `final`: an event was scheduled, dispatched 1 ms later), `deliver` (`name`, `final`, `ok`: all listeners were called, `ok` is false when one threw), `report` (`src` of `'listener'` / `'error'`, `msg`, `via` of `'event'` / `'console'`, and `name` for `'listener'`: the package reported a listener error or an error without an `error` listener). Events dropped by the stop gate are not reported.

```alias
let events = []
let cli = new WServBroadcastClient(instWConverClient, {
    onTrace: (e) => {
        events.push(e) // e.g. { type: 'result', n: 1, ok: true, reason: 'ok', msgs: 0 }
    },
})
```

## Diagnostic output (`opt.logDetail`, `opt.funLog`)
The package never writes error values to the console by itself. Whenever it has to report something that no `error` listener receives, it goes through the shared diagnostic output of `wsemi` (`getDiag`):

* a self-reported error (`{ msg, err }`, e.g. `[sys:polling] permission denied`, `[sys:polling] verifyPolling error`, the summary of polls rejected because of `maxClients`, a failed poll) when **no `error` listener** is registered;
* a throw of a listener of one of the package's events when **no `error` listener** is registered, after the instance was stopped (`clearBroadcast`), or when the thrown listener is the `error` listener itself (also when the `error` listener throws while the package reports another listener's throw);
* the server hint that `instWConverServer` is not an effective object (fixed text);
* the server warning at startup, once per instance, when `verifyPolling` is not given: `console.warn('[w-serv-broadcast] no verification is set, anyone who can connect can use this service; set opt.verifyPolling to require it', { fn: 'w-serv-broadcast', reason: 'noVerifyPolling' })`. It does not depend on `opt.debug` or `opt.logDetail`; polls are still let through. With `opt.funLog` it goes only to that function, which can recognize it by `safe.reason`.

By default (`console.error`, hint via `console.log`, startup warning via `console.warn`) only a fixed label and a **safe summary** is printed, never the value: `console.error('[w-serv-broadcast] [sys:polling] permission denied', { src: 'error', errType: 'string' })`. The summary has `src` (`'error'` for a self-reported error, `'listener'` for a listener throw), `name` (the event name of the listener, `'listener'` only), `fn` and `reason` (startup warning only), `errType` (the class name of an error, or the `typeof` name of another value) and `errCode` (only a code from the built-in whitelist). The value (the return value or the thrown value of `verifyPolling` or `getToken`, the thrown value of a listener, an invalid poll response) can contain a token or a user identity, so it is not printed.

* `opt.logDetail: true` (both constructors): print the detail instead of the summary, `console.error(label, detail)`, where `detail` is the value after masking: credentials (URLs with account and password, `password` / `token` / `Authorization` / `Bearer` values, ...) and every token the instance has seen (`__sysToken__` of the polling inputs on the server, the results of `getToken` on the client; the most recent 64) become `***`.
* `opt.funLog(label, safe, detail)` (both constructors): the diagnostic output goes only to this function (nothing is written to the console, `logDetail` has no effect); `detail` is the masked detail as above. A throw or a rejected promise of `funLog` is swallowed and never affects the package. A `funLog` with the property `noDetail === true` is called with `(label, safe)` only.
* A `logDetail` that is given and not a boolean, or a `funLog` that is given and not a function (or one that throws when it is read), is treated as not given: `logDetail` is `false`, and without a `funLog` the output goes to the console. The constructor does not throw.
* `opt.debug: true` (both constructors, default `false`; only the boolean `true` turns it on): the constructor reports every option that was given but is invalid and therefore uses its default, and every option name it does not know (for example a misspelled one), e.g. `[w-serv-broadcast WServBroadcastServer] invalid opt.logDetail: must be a boolean, using default false`. A report contains only the option name and a description, never the value, and is made once per option in a process. A process makes at most 256 different reports, counted together with those of the other packages that use `wsemi`; further new ones are not reported. It goes to `opt.funLog` as `(msg, { fn, reason, key })` when a valid one is given (`reason` is `'invalid'`, `'unreadable'` or `'unknown'`), otherwise to `console.warn(msg)`.

The content of the `error` **event** is not changed: it is still `{ msg, err }` with the original `err` (not masked), because the listener is your code. If you log it, do not print `err` blindly (`err` can hold the return value or the thrown value of your `verifyPolling` / `getToken`).

## Installation

### Requirements
| Environment | Version |
| --- | --- |
| Node.js (server and client) | 24 or later |
| Chrome | 71 or later |
| Edge | 79 or later |
| Firefox | 78 or later |
| Safari, iOS | 16.4 or later |

The browser versions follow from the syntax and the built-in objects used by this package and by the parts of `wsemi` it uses; they were not tested on each of these versions. The communication object may need newer ones, see its documentation. The constructor of the client throws when `AbortController` is not available, or when `crypto.getRandomValues` is not available and the communication object has no valid `clientId` of its own.

### Using npm(ES6 module):
```alias
npm i w-serv-broadcast
```

#### Example for w-serv-broadcast-server:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-serv-broadcast/blob/master/srv.mjs)]
```alias
import WConverhpServer from 'w-conver-hapi/src/WConverhpServer.mjs'
import WServBroadcastServer from './src/WServBroadcastServer.mjs'

let ms = []

let opt = {
    port: 8080,
    apiName: 'api',
    pathStaticFiles: '.', //要存取專案資料夾下web.html, 故不能給dist
    verifyConn: () => {
        return true
    },
}

//instWConverServer
let instWConverServer = new WConverhpServer(opt)

//instWConverServer
instWConverServer = new WServBroadcastServer(instWConverServer)

//啟動後要等client連入才有辦法收broadcast, 故須延遲觸發
setTimeout(() => {

    let n = 0
    let t = setInterval(() => {
        n++
        instWConverServer.broadcast(`n=${n}`)
        console.log('broadcast n', n)
        ms.push({ broadcast: n })
        if (n >= 5) {
            clearInterval(t)
        }
    }, 1500)

    //broadcast給前端還需要時間處理, 故不能於滿足條件n就stop
    setTimeout(() => {
        instWConverServer.clearBroadcast()
        instWConverServer.stop()
        console.log('ms', ms)
    }, 10000)

}, 3000)

instWConverServer.on('clientEnter', function(clientId, data) {
    console.log(`Server[port:${opt.port}]: clientEnter`, clientId, data)
})
instWConverServer.on('clientLeave', function(clientId, data) {
    console.log(`Server[port:${opt.port}]: clientLeave`, clientId, data)
})
instWConverServer.on('clientChange', function(numClients) {
    console.log(`Server[port:${opt.port}]: clientChange`, numClients)
})
instWConverServer.on('error', function(err) {
    console.log(`Server[port:${opt.port}]: error`, err)
})
instWConverServer.on('handler', function(data) {
    // console.log(`Server[port:${opt.port}]: handler`, data)
})

// Server[port:8080]: clientEnter {random} { clientId: {random} }
// Server[port:8080]: clientChange 1
// broadcast n 1
// broadcast n 2
// broadcast n 3
// broadcast n 4
// broadcast n 5
// ms [
//   { broadcast: 1 },
//   { broadcast: 2 },
//   { broadcast: 3 },
//   { broadcast: 4 },
//   { broadcast: 5 }
// ]
// Server[port:8080]: clientLeave {random} { clientId: {random} }
// Server[port:8080]: clientChange 0
```

#### Example for w-serv-broadcast-client in node.js:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-serv-broadcast/blob/master/scl.mjs)]
```alias
import WConverhpClient from 'w-conver-hapi/src/WConverhpClient.mjs'
import WServBroadcastClient from './src/WServBroadcastClient.mjs'

let ms = []

let opt = {
    url: 'http://localhost:8080',
    apiName: 'api',
}

//instWConverClient
let instWConverClient = new WConverhpClient(opt)

//instWConverClient
instWConverClient = new WServBroadcastClient(instWConverClient)

instWConverClient.on('broadcast', function(data) {
    console.log(`broadcast`, data)
    ms.push({ receive: data })
})
instWConverClient.on('openOnce', function() {
    console.log(`openOnce`)
    ms.push({ event: 'openOnce' })
})
instWConverClient.on('open', function() {
    console.log(`open`)
    ms.push({ event: 'open' })
})
instWConverClient.on('error', function(err) {
    console.log(`error`, err)
})

setTimeout(() => {
    instWConverClient.clearBroadcast()
    console.log('ms', ms)
}, 13000)

// openOnce
// open
// broadcast n=1
// broadcast n=2
// broadcast n=3
// broadcast n=4
// broadcast n=5
// ms [
//   { event: 'openOnce' },
//   { event: 'open' },
//   { receive: 'n=1' },
//   { receive: 'n=2' },
//   { receive: 'n=3' },
//   { receive: 'n=4' },
//   { receive: 'n=5' }
// ]
```

### In a browser(UMD module):

Add script for w-serv-broadcast-client.
```alias
<script src="https://yuda-lyu.github.io/w-serv-broadcast/dist/w-serv-broadcast-client.umd.js"></script>
```

#### Example for w-serv-broadcast-client in web:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-serv-broadcast/blob/master/web.html)]
```alias
<script src="https://yuda-lyu.github.io/w-conver-hapi/dist/w-converhp-client.umd.js"></script>
<script src="https://yuda-lyu.github.io/w-serv-broadcast/dist/w-serv-broadcast-client.umd.js"></script>

//WConverhpClient
let WConverhpClient = window['w-converhp-client']

//WServBroadcastClient
let WServBroadcastClient = window['w-serv-broadcast-client']
    
let opt = {
    url: 'http://localhost:8080',
    apiName: 'api',
}

//instWConverClient
let instWConverClient = new WConverhpClient(opt)

//instWConverClient
instWConverClient = new WServBroadcastClient(instWConverClient)

instWConverClient.on('broadcast', function(data) {
    console.log(`broadcast`, data)
})
instWConverClient.on('openOnce', function() {
    console.log(`openOnce`)
})
instWConverClient.on('open', function() {
    console.log(`open`)
})
instWConverClient.on('error', function(err) {
    console.log(`error`, err)
})
// openOnce
// open
// broadcast,n=1
// broadcast,n=2
// broadcast,n=3
// broadcast,n=4
// broadcast,n=5
```

## 用法
伺服端與前端寫於同一支ES module,以Node.js執行;通訊層用 `w-conver-hapi`(須另行安裝),占用本機8080埠,並由其於工作目錄建立 `uploadTemp` 資料夾.

```alias
import WConverhpServer from 'w-conver-hapi/src/WConverhpServer.mjs'
import WConverhpClient from 'w-conver-hapi/src/WConverhpClient.mjs'
import WServBroadcastServer from 'w-serv-broadcast/src/WServBroadcastServer.mjs'
import WServBroadcastClient from 'w-serv-broadcast/src/WServBroadcastClient.mjs'

//伺服端: 包裝通訊物件後即可broadcast
let comm = new WConverhpServer({
    port: 8080,
    apiName: 'api',
    useInert: false,
    verifyConn: () => true, //示範用全部放行, 正式部署須驗證連線之token
})
let srv = new WServBroadcastServer(comm) //正式部署另須給verifyPolling(前端配getToken)驗證輪詢身分
srv.on('clientEnter', (clientId) => {
    console.log('clientEnter')
    srv.broadcast({ text: 'hello' }) //廣播給目前在線之全部前端
})

//前端(Node.js或瀏覽器)
let cli = new WServBroadcastClient(new WConverhpClient({ url: 'http://localhost:8080', apiName: 'api' }))
cli.on('broadcast', async (data) => {
    console.log('broadcast', data)

    //停止: 前端與伺服端各呼叫clearBroadcast, 再停止通訊伺服器
    cli.clearBroadcast()
    srv.clearBroadcast()
    await srv.stop()

})

// => clientEnter
// => broadcast { text: 'hello' }
```

## Breaking changes
Changes of the version after 1.1.97.

* **A synchronous generator function (`function*`) is no longer accepted as a function.** This follows `wsemi` 1.9.136. Calling such a function only returns a generator object and does not run its body. It is now treated like an `async function*`: the constructor throws the usual error for `emit`, `on`, `off`, `execute`, `getToken` and `verifyPolling`. Before, a `verifyPolling` of this kind was accepted and rejected every poll. Use a normal or an `async` function.

Changes of the version after 1.1.96.

* **A poll during which the server is stopped is rejected.** This concerns only code in the server process that gives the `execute` event an object whose getters call `clearBroadcast()`. Before, that poll was answered, or rejected with `[sys:polling] error` when the getter also threw. Now it is rejected with `[sys:polling] stopped`, and `verifyPolling` is not called. Polls that arrive through a connection are plain data and are not affected.

Changes of the version after 1.1.95.

* **A finite number returned by `getToken` is sent as its text.** Before, it was sent as `''`. A `verifyPolling` that lets polls without a token through now sees the text of the number; return `undefined` when there is no token.
* **An object of `getToken` whose `then` throws when it is read counts as no token.** The poll is sent with `''`; before, that round failed with an `error` event.

Changes of the version after 1.1.94.

* **Constructing a server again on the same communication object emits the remaining events of the old server first.** Before, the `clientLeave` and `clientChange` events that `clearBroadcast()` emits for the clients still online arrived about 1 ms later, so listeners added right after constructing the new server got them too. Now they are emitted inside the constructor, before the new server starts to work. Listeners that were already there get the same events, but before the constructor returns. If you waited a moment between `clearBroadcast()` and the new server, you can stop doing so; if a listener that stays on the object uses the variable that holds the new server, that variable is not set yet at that moment.
* **`broadcast()` and `getMessages()` throw one fixed error when the data cannot be copied.** Before, the original error came out, for example a `RangeError` for an object nested thousands of levels deep. Now it is an `Error` with the message `invalid data: must be a value that can be copied`, and the original one is its `cause`. If you check the class or the message of the error, check `err.cause` instead.
* **The browser versions in the documentation are corrected.** The code is not changed: it already needed the versions listed in "Requirements", while the documentation named older ones.

Changes of the version after 1.1.93.

* **Each client gets its own copy of a broadcast.** Before, code in the server process that polls through the `execute` event (without a transport that serializes) got the object shared by all queues, so changing it changed what the other clients and `getMessages()` got. Now it gets a copy. If you relied on the shared object, call `broadcast()` again with the new value. Clients on the other side of a connection see no difference. Copying takes time on the server for every poll that returns messages, mostly for objects with many properties.
* **Values that cannot be copied are handed over as they are.** `broadcast()`, `getMessages()`, polling and the input given to `verifyPolling` now copy with `cloneData` of `wsemi`. A message that is itself a function, an `Error`, a `Blob` and so on stays the same object; before, it became an object without its content, for example `{}` for an `Error`. Clients connected through `w-conver-hapi` therefore receive a string such as `'Error: boom'` for an `Error`, message included, and `null` for a function; before, they received `{}` for both. To control what clients see of an error, broadcast a plain object with the fields they need. Binary data (`Buffer`, typed arrays, `ArrayBuffer`) is copied as a block, much faster than before; a property added to such a value is not copied.
* **A communication object whose methods are all inherited is used.** An instance of a class with `emit`, `on` and `off` (server) or `emit`, `on` and `execute` (client) on its prototype and without own enumerable properties was treated as missing: the server used another, unconnected EventEmitter instead, and the client threw `instWConverClient is not an effective object`. Now both use the object you gave. If you wrapped such an instance or added a property to it for this reason, you can stop doing so.
* **A `clientId` of the communication object that throws when it is read no longer makes the client's constructor throw.** It is treated as not given: the client polls with a random `clientId`, and it is reported once when `opt.debug` is `true`. If you relied on the throw, check the `clientId` before constructing.
* **The notice that the server uses an EventEmitter of its own comes after the options are checked** (`instWConverServer is not an effective object, and set instWConverServer to an EventEmitter`). When an option makes the constructor throw, the notice is not printed any more; otherwise it follows the reports about the options of `opt.debug`. If a test compares the order of these lines, update it.
* **Server `onTrace`, `leave` of `alive`: the queue is already deleted when the callback runs.** Before, inside this callback `hasClient(clientId)` was still `true` and `getMessages()` still had the queue, while `getClients()` no longer listed the client; a poll with the same `clientId` from inside the callback took the old broadcasts. Now all of them agree, and such a poll gets a new, empty queue. If you read the unretrieved broadcasts of a leaving client in this callback, read them earlier, for example with `getMessages()` on a timer of your own.
* **Client `onTrace`: nothing is reported after `stop`** when `clearBroadcast()` is called inside the `execute` of the communication object and `execute` then throws or returns no promise. Before, one `result` followed `stop`. If you count one `result` for every `request`, do not expect it for a round in which the client is stopped.
* **A reply that is an array with holes makes the round fail once** (`{ msg: '[sys:polling] error', err }`, where `err` is the reply), like any other reply of the wrong shape. Before, the round reported `result` twice, first `'ok'` and then `'error'`. The server of this package never sends such a reply.

Changes of the version after 1.1.90.

* **The polling input has the additional key `mark`** (a string). It is `{ clientId, mark }`, or `{ clientId, mark, __sysToken__ }` with `getToken`; before, it was the same without `mark`. A `verifyPolling` sees it. If your hook, a proxy or a test compares the whole input, or accepts only known keys, let `mark` through. See "Missed broadcasts (`missed`)".
* **`getToken` has a time limit.** A call that does not settle within 10 seconds makes that round fail (`{ msg: '[sys:polling] error', err }`, where `err` is an `Error` with the message `getToken timeout`), and the next round calls `getToken` again; before, the client stopped polling without an `error` event. Set `opt.tokenTimeoutMs` to change it.
* **New client event `missed`.** It reports that broadcasts may have been lost. If you got the complete state again on every `open`, do it on `openOnce` and `missed` instead. If your communication object already uses an event named `missed`, both arrive under the same name.
* **New server function `hasClient(clientId)`.** It is added to the communication object, like `getClients`, and replaces a property of that name.

Changes of the version after 1.1.89.

* **`data` of `clientEnter` / `clientLeave` and of `getClients()` is always `{ clientId }`.** Before, it was the polling input without `__sysToken__`. If you need other fields of the polling input, take them inside `verifyPolling` and keep them yourself.
* **`opt` must be a plain object** (both constructors; `undefined` and `null` mean "not given"). A class instance, an array, a string and so on make the constructor throw `invalid opt: must be a readable object`.
* **`logDetail` / `funLog` of the wrong type no longer make the constructor throw.** Before, the messages were `invalid opt.logDetail` / `invalid opt.funLog`. Now a value of the wrong type, or one that throws when it is read, is treated as not given: `logDetail` is `false`, and without a `funLog` the output goes to the console. If you relied on the throw to notice a wrong type, set `opt.debug: true` to get these reports (on the client the name in the brackets is `w-serv-broadcast WServBroadcastClient`):
  * `[w-serv-broadcast WServBroadcastServer] invalid opt.logDetail: must be a boolean, using default false`
  * `[w-serv-broadcast WServBroadcastServer] invalid opt.funLog: must be a function, using default none`
* **New messages for a wrong `verifyPolling` / `getToken`** (the constructor still throws):

  | Before | Now |
  | --- | --- |
  | `opt.verifyPolling is not a function` | `invalid opt.verifyPolling: must be a function` |
  | `opt.getToken is not a function` | `invalid opt.getToken: must be a function` |
* **Functions are checked when constructing.** An `emit` of the communication object that is not a function now makes the constructor throw (`instWConverServer is not an EventEmitter` / `instWConverClient is not an EventEmitter`). Async generator functions are not accepted for `emit`, `on`, `off` (server), `execute` (client), `verifyPolling` and `getToken`, because calling one only returns an iterator.
* **`verifyPolling` has a time limit.** A call that does not settle within 10 seconds is denied; set `opt.checkTimeoutMs` to change it.
* **New limits**: a `clientId` has 1 to 128 UTF-16 code units (the `length` of the JavaScript string), a token has at most 16384, and at most 10000 clients are online at the same time (set `opt.maxClients` to change it). See "Limits".
* **A custom `clientId` whose length is over 128 is no longer used by the client.** The client polls with a random `clientId` instead. With `opt.debug: true` it is reported once, without the value: `[w-serv-broadcast WServBroadcastClient] invalid instWConverClient.clientId: must be a string of 1 to 128 characters, using default a random value`.
* **A `true` of `verifyPolling` may still end without `clientEnter` and `clientLeave`.** This happens when it arrives after `checkTimeoutMs`, when `maxClients` is reached, when the server is stopped, or when the `clientId` went offline and was re-entered during the verification. If you bind a `clientId` to an identity in the hook, see "Identity verification (polling)".
* **Polls pending when the server is stopped get an answer.** They are rejected with `[sys:polling] stopped`; before, they got no reply. This includes a poll that is being dispatched while an `execute` listener registered before this package stops the server.
* **The server prints a warning at startup when `verifyPolling` is not given.** Polls are still let through as before. See "Diagnostic output".

## Upgrade Notes
* **Behavior change (client `timePolling`)**: a value above 2147483647 (the timer limit) now falls back to the default 2000 ms instead of being cut to the limit, and strings that are not decimal numbers such as `'0x10'` also fall back to the default (before, `'0x10'` polled every 16 ms). Valid integers and numeric strings such as `'500'` work as before.
* **Behavior change (client `onTrace`)**: calling `clearBroadcast()` inside the `tick` or `request` callback of the client's `onTrace` now takes effect for that round. Before, that round was still sent after the stop (`getToken` was still called, the `execute` of the communication object was still called, and `request` was still reported after `stop`). Code that does not stop inside these callbacks, and code that does not provide `onTrace`, is unaffected (same order, content and timing of the events).
* **Behavior change (client polling)**: the first `[sys:polling]` is now sent right after construction (in the next timer phase) instead of after the first `timePolling` interval (2 s by default); the following polls keep the same cadence, counted from construction. `openOnce` / `open` therefore arrive about one interval earlier, and so does `clientEnter` on the server. Attach your listeners synchronously after `new` (a listener attached later, for example after an `await`, may miss the first `openOnce`). With `getToken`, an async `getToken` (one that returns a promise) is awaited before the first poll is sent (nothing is sent while it is pending); only a `getToken` that synchronously returns a non-string (for example `undefined` because the token is not ready yet) makes the first poll carry an empty token, which a `verifyPolling` that requires a valid token denies (one extra `error` on the client until the next poll). Calling `clearBroadcast` before the first poll sends nothing.
* **Breaking change (diagnostic output)**: the package no longer prints the value of an error to the console. Before, `console.error('[w-serv-broadcast] <msg>', err)` printed the original `err` when there was no `error` listener, after a stop, and the `wsemi` event dispatcher printed `[wsemi w-serv-broadcast] listener of '<event>' threw:` with the original thrown value when a listener threw without an `error` listener or when the `error` listener itself threw. Now only a label and a safe summary are printed (see "Diagnostic output"); the label of a listener throw is `[w-serv-broadcast] listener of event[<event>] error` (also for the `error` listener). Use `opt.logDetail: true` or `opt.funLog` to get the detail (masked). Code that parsed these console lines must be updated; the `error` event, its `{ msg, err }` content, the order of events and the observation events are unchanged (new: `report` with `src: 'listener'`, `name: 'error'`, `via: 'console'` for an `error` listener that throws).
* New optional `logDetail` / `funLog` options on both constructors (see "Diagnostic output"); a given value of the wrong type makes the constructor throw. Requires `wsemi` 1.9.33 or later. (superseded, see Breaking changes)
* New optional `onTrace` option on both constructors (see above). Not providing it keeps the previous behavior; there are no breaking changes.
* Going offline (online timeout) now clears the `clientId`'s queue **before** `clientLeave` / `clientChange` are emitted. Previously the queue was removed by a timer up to 1 second later, so a poll with the same `clientId` inside that window (for example another user who just got the `clientId` bound after your `clientLeave` handler released it) received the broadcasts left behind. The events, their payloads and the online detection are unchanged.
* New server option `verifyPolling` and new client option `getToken` (both optional). **Not providing them keeps the previous behavior** (polling is not verified; for an input without `__sysToken__` the input object is handed to `clientEnter` / `clientLeave` as is (superseded, see Breaking changes), replies stay synchronous). Existing code needs no change, but if polling must be restricted to authenticated users you must inject `verifyPolling` on the server **and** provide `getToken` on the client.
* Order of deployment: update the server first (with `verifyPolling`), then the clients. A client without `getToken` sends no token, so a `verifyPolling` that requires a valid token denies it (`[sys:polling] permission denied` on every poll, no connection, no broadcast) until its page is reloaded with a version that provides `getToken`; a `verifyPolling` that accepts an empty token lets it through, as you decide.
* `verifyPolling` / `getToken` given but not a function (other than `undefined` / `null`) makes the constructor throw (`opt.verifyPolling is not a function` / `opt.getToken is not a function`) instead of silently skipping verification. (superseded, see Breaking changes)
* Every denied poll emits one `error` event on the server: on a public endpoint, an anonymous caller can generate as many `error` events as polls (same order of magnitude as polls rejected by the transport layer); rate limiting is not part of this package.
* With `verifyPolling` provided, the reply of a poll is asynchronous (sent after the hook settles). Another `execute` listener registered on the same event object **after** this package and answering `[sys:polling]` synchronously (for example a data channel that answers every function name with `invalid token`) therefore settles the request first and the poll fails; such a listener must skip `[sys:polling]` (not answer it). Without `verifyPolling` the reply is synchronous and registration order alone decides, as before.
* The fixed key `__sysToken__` is reserved for the token in the polling input and is **always** removed before `clientEnter` / `clientLeave` (and the online-client data returned by `getClients`) see the input, **whether or not `verifyPolling` is provided**: a credential must never reach event data or logs. When the input carries that key, the server hands a copy without it to the listeners and never modifies the object it received; an input without that key is handed over as the same object, exactly as before. The only visible difference from earlier versions is for inputs that contain the key, which is sent only by a client that has `getToken` set. (superseded, see Breaking changes)

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-serv-broadcast/WServBroadcastServer.html).