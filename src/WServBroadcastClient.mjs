import get from 'lodash-es/get.js'
import each from 'lodash-es/each.js'
import genID from 'wsemi/src/genID.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import haskey from 'wsemi/src/haskey.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import genEeEmit from './genEeEmit.mjs'
import { checkOptLog, genDiag } from './genDiag.mjs'
import checkClientId from './checkClientId.mjs'
import checkEmitter from './checkEmitter.mjs'
import cvToken from './cvToken.mjs'
import genPollToken from './genPollToken.mjs'
import pollingTokenKey from './pollingTokenKey.mjs'


//OPT_KEYS, 本端宣告之選項: 建構時依序各讀取一次, 其後opt被改寫不影響; opt.debug為true時, 其外之鍵由getOptReader提示
const OPT_KEYS = ['getToken', 'tokenTimeoutMs', 'timePolling', 'onTrace', 'logDetail', 'funLog']


/**
 * 瀏覽器端之資料控制與廣播器
 *
 * 身分驗證責任：本套件不驗證身分(token)，只依opt.getToken於每次輪詢之輸入帶使用端提供之token；驗證一律由伺服端使用端注入之WServBroadcastServer之opt.verifyPolling負責，未提供getToken時輪詢不帶token，伺服端未注入verifyPolling時任何能通過通訊層者皆可輪詢(預設為放行，伺服端於啟動時提示一次)。使用端須自行完整驗證，包含連線之token、輪詢之身分與各函數之授權。
 *
 * @class
 * @param {Object} instWConverClient 輸入通訊服務實體物件，須為具emit、on與execute函數之eventemitter3事件物件(例如wsemi之evem所建立者)，可使用例如WConverhpClient等建立，各函數可繼承而來，故方法全在原型上之類別實例(沒有自有可列舉鍵)亦為有效；未給、emit或on缺少或不是可用之函數(instWConverClient is not an EventEmitter)、execute缺少或不是可用之函數(instWConverClient.execute is not a function)時，因無法輪詢而於建構時拋錯，generator函數(async與sync)亦不可。通訊物件上之clientId(長度1至128之字串，長度以UTF-16碼元計，即JavaScript之length，例如一個表情符號多為2以上)可自訂本前端之識別，須唯一，否則與他人互相取走訊息，未給、不合或讀取即拋錯者隨機產生(給了而不合或讀取即拋錯者，opt.debug為true時提示一次，不含值)。同一通訊物件只能建立一個本前端，重建前須先呼叫clearBroadcast。本套件以execute('[sys:polling]', { clientId, mark }, cbProgress, { signal })輪詢(mark為本前端所知之記號，未知為空字串，見回傳之missed；有給opt.getToken者另帶__sysToken__)，第4參數之signal供停止時中止在途之輪詢(見clearBroadcast)，包裝通訊物件之execute者須原樣轉交第4參數；通訊物件須於每次呼叫結束移除其掛於該signal之監聽，且該監聽不得拋錯(於Node以uncaughtException結束行程)，WConverhpClient 2.1.8以上皆符合；執行環境須為Chrome 71、Edge 79、Firefox 78、Safari與iOS 16.4、Node.js 24以上(依所用語法與內建物件推得，含所用之wsemi；通訊物件另有要求者依其文件)；沒有AbortController，或未自訂clientId而沒有crypto.getRandomValues者，建構時拋錯
 * @param {Object} [opt={}] 輸入設定物件，預設{}，undefined與null視為未給；須為一般物件，給了類別實例、陣列、字串、函數等時於建構時拋錯(invalid opt: must be a readable object)。各選項只於建構時讀取一次，其後改動opt不影響
 * @param {Boolean} [opt.debug=false] 輸入是否提示給錯之選項，預設false。恰為true時，給了而無效致取預設之鍵與未宣告之鍵(例如拼錯鍵名)各提示一次(同一鍵每行程只提示一次；每行程合計最多提示256種，與同行程其他使用wsemi之套件共用此數，滿後之新種類不再提示)，提示只含鍵名與種類描述、不含值；有給有效之opt.funLog時交給它，否則以console.warn輸出
 * @param {Integer} [opt.timePolling=2000] 輸入每次輪詢間隔時間正整數，單位為毫秒ms，預設2000，數字字串亦可，須在1至2147483647(計時器上限)之內，超出範圍與其他無效值(如0、小數、'0x10'、Infinity)取預設；須明顯小於伺服端之在線逾時(固定10秒)，否則伺服端會判定斷線並丟棄期間之廣播。建構完成後立即輪詢一次(於建構子回傳後之計時器階段發出，不等滿一個間隔)，其後依此間隔(由建構起算)輪詢；監聽須於new之後同步掛上，否則可能錯過首輪之事件(例如openOnce)；首輪發出前即呼叫clearBroadcast者不發出任何輪詢
 * @param {Function} [opt.getToken=null] 輸入取得token之函數(sync或async皆可)，由使用端提供，預設null(輪詢輸入不帶token，恰為{ clientId, mark })。給予函數時，每輪輪詢前呼叫(不帶參數)，將其回傳之字串放於輪詢輸入之固定鍵__sysToken__(有限數字轉為其文字，其餘非字串取空字串；給了而不可用之值於opt.debug為true時提示一次，不含值，undefined與null為沒有token之正常表示而不提示)，供伺服端opt.verifyPolling驗證，伺服端不將token交給使用端監聽(clientEnter等之data恆為{ clientId })；伺服端只收長度16384以內之token(長度同以UTF-16碼元計)，超過者拒絕該輪([sys:polling] invalid token)，本前端不檢查長度；每輪重新取得，故token可輪替；首輪於建構完成後立即發出：getToken同步回傳token者首輪即帶該token，同步回傳undefined等不可用之值者(例如token尚未備妥)首輪帶空字串(要求token之伺服端會拒絕該輪)，回傳Promise(例如async函數)或其他具then函數之物件者首輪等其resolve後才發出(取得期間不發出輪詢，resolve之值依同一規則轉換)。每輪回傳同一個尚未完成之Promise者(例如使用者登入後才完成)，本前端只於其上等候一次，其後各輪接手其結果，等候再久亦不累積。getToken拋錯、reject或逾時(見opt.tokenTimeoutMs)時該輪不發出輪詢，以{ msg: '[sys:polling] error', err }通知並轉為未連線，下一輪重新取得；取得token期間呼叫clearBroadcast者，其後不發出輪詢、不派發事件(本套件不中止使用端之getToken，惟其結果被丟棄)。token隨每次輪詢明文送出，傳輸安全(例如HTTPS)由使用端與通訊層負責。給了非函數(undefined與null除外；generator函數(async與sync)亦不可)或讀取即拋錯時，於建構時拋錯(invalid opt.getToken: must be a function)
 * @param {Integer} [opt.tokenTimeoutMs=10000] 輸入每輪取得token(opt.getToken)之時限正整數，單位為毫秒ms，預設10000，數字字串亦可，須在1至2147483647(計時器上限)之內，無效值取預設；未給opt.getToken者無作用。逾時即該輪失敗：不發出輪詢，以{ msg: '[sys:polling] error', err }通知並轉為未連線(err為固定訊息getToken timeout之Error，不含使用端之值)，下一輪重新呼叫getToken，此時前一次呼叫可能仍在進行。逾時後才得到之token不送出，惟仍列入診斷輸出之遮罩；逾時後才reject者捨棄，不成為未處理之rejection。取得token期間不發出輪詢，歷時達伺服端之在線逾時(固定10秒)者會被判為離線。同步執行之getToken無法中斷，時限對其無效。取得token期間呼叫clearBroadcast者不等時限，其計時器隨即清除
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，格式為(e)=>{}，預設null(未給或非函數時不組事件物件，行為、時序與效能同未提供；給了非函數或讀取即拋錯者視為未給，opt.debug為true時提示一次)，供測試與診斷以事件(而非等待毫秒)同步。於內部事件發生當下同步呼叫，e為凍結之事件物件{ type, ... }(欄位皆為原始值)；回調不帶接收者呼叫，其同步拋錯與回傳之rejection皆忽略，不影響輪詢與結果，回傳值不使用。type有：start(建構完成起輪詢，ms為輪詢間隔)、tick(輪詢計時器每次觸發〔含建構後立即之首輪〕，n為已開始之輪數，skipped為前一輪尚在途而本次略過〔不重入〕；於本事件之回調內停止者該輪不發出，不呼叫getToken與通訊物件之execute，不再通知request)、request(對通訊物件發出第n輪之輪詢，token為布林，表示該輪輸入是否帶token〔有給getToken者為true〕，不含token之值；getToken拋錯、reject或逾時之該輪不發出；於本事件之回調內停止者該輪亦不發出，不呼叫通訊物件之execute)、result(第n輪結果，reason為'ok'〔合格回應，msgs為回應之訊息數，告知記號之該則不計〕、'invalid'〔回應不合協定〕或'error'〔execute之reject、同步拋錯、未回傳Promise、getToken拋錯、reject或逾時〕，ok為reason是否為'ok'；皆早於該輪對應事件之派發；停止後不通知，於通訊物件之execute內停止者亦同)、emit(本套件事件已排定於1ms後派發，name為事件名)、deliver(事件已派發而監聽器皆已呼叫完，name為事件名，ok為監聽器是否皆未拋錯，final恆為false)、report(本套件改以error事件或診斷輸出〔console.error或opt.funLog〕通報：src為'listener'〔監聽器拋錯，name為其事件名；監聽器拋錯而error監聽器亦拋錯時，先通知後者〔name為'error'、via為'console'〕再通知原事件之通報〔via為'event'〕〕或'error'〔本套件自發之error於無error監聽者〕，msg為其描述字串，via為'event'或'console')、stop(clearBroadcast首次呼叫完成，inflight為停止時是否有進行中之輪詢〔已開始而尚未結算者，含尚未發出請求者，例如取得token期間，或停止於tick、request之回調內〕)。停止後除停止當下已在進行之那次派發之deliver與report外不再通知；停止前已排定而於停止後被閘門丟棄之事件不通知；回調內停止者，其後本應接續之動作(發出該輪輪詢、呼叫getToken、通知後續事件)皆不執行
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否還原為遮罩後之細節(供除錯)，預設false。本套件之診斷輸出(error事件無監聽者時之error、停止後或error監聽器之監聽器拋錯)一律經wsemi之getDiag：預設false時只輸出固定標籤與安全摘要{ src, name, errType, errCode }，不含值(err可能含token或使用者識別)；true時console輸出遮罩後之細節(憑證樣式與getToken所得之token〔最近64個〕皆遮罩為***)。給了非布林值或讀取即拋錯者視為未給、取預設，opt.debug為true時提示一次
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，預設null。給予時診斷輸出只交給它(不寫console，logDetail不作用)，detail為遮罩後之細節；其同步拋錯與回傳之rejection皆吞下，不影響本套件；帶屬性noDetail===true者只以(label, safe)呼叫。給了非函數或讀取即拋錯者視為未給、取預設(寫console)，opt.debug為true時提示一次
 * @returns {Object} 回傳事件物件，可監聽openOnce、open、missed、broadcast、error事件，另掛載clearBroadcast函數供停止輪詢。輪詢回應須為陣列且元素皆為具字串mode之物件(本套件伺服端之回覆形狀；陣列含空洞者亦不合)，否則整包視為輪詢失敗(err為回應原值)且不視為已連線；mode為broadcast者派發，mode為mark者為伺服端告知之記號(見下)，其他mode略過。openOnce於第一次收到合格回應時發出一次；open於由未連線轉為連線時發出(首次或失敗後恢復)；broadcast帶伺服端所廣播之data(伺服端廣播undefined者為null)。missed(不帶參數)於伺服端判定本前端之廣播可能已遺失時發出：本前端逾伺服端之在線逾時才恢復輪詢、伺服端已重啟，或前次回覆於途中遺失；此時open未必發出(通訊物件自行重試而成功者，本前端未曾轉為未連線)，故以廣播維持狀態者須於openOnce取得完整狀態，並於每次missed重新取得，不必另於open補取。同一次回覆之派發次序為openOnce、open、missed、broadcast；首次連線不發出(尚無所知之記號)；期間沒有廣播者亦會發出(伺服端已無從得知是否有過廣播)。判定之依據為記號：本前端每輪帶其所知之記號mark，伺服端以{ mode: 'mark', data: { mark, missed } }告知現行者，data.mark不是非空字串者略過該則；伺服端為不支援記號之舊版時不發出missed，其餘照常；已連線後伺服端換為支援記號者(例如升版重啟)，首次得知記號時發出一次。記號在單一伺服端行程之記憶體內，有多個伺服端行程時須使同一前端之輪詢固定到同一行程，否則每次換行程皆發出missed。每輪輪詢失敗(含通訊物件execute之reject〔例如伺服端以固定訊息拒絕：未通過opt.verifyPolling為[sys:polling] permission denied，在線數已滿為[sys:polling] too many clients，伺服端停止時為[sys:polling] stopped〕、同步拋錯、未回傳Promise、getToken拋錯、reject或逾時，及回應不合協定)發一則{ msg: '[sys:polling] error', err }並轉為未連線，恢復時再發open，不另提供斷線事件；同一事件物件上另有通訊物件自身之error(例如WConverhpClient每次嘗試失敗之訊息)，不代表該輪失敗。傳遞為至多一次：兩次成功輪詢之間隔達伺服端在線逾時、或伺服端之回覆送不到時，期間或同批之廣播遺失，恢復後由missed事件得知。clearBroadcast為停止並釋放，可重複呼叫，其後不再派發本套件之事件(含停止前已排定、停止時在途之輪詢結果)，於opt.onTrace之tick或request回調內呼叫者該輪不再發出(不呼叫getToken與通訊物件之execute)，並中止停止時在途之輪詢請求：通訊物件支援execute之opt.signal者(例如WConverhpClient 2.1.8以上)，該請求不再重試、不再發出其error與重試訊息、不再呼叫getToken，停止後本套件除已排定之派發計時器(1ms內觸發而不派發)外不再持有計時器與在途之請求(行程可立即結束)；伺服端已開始處理之該次輪詢照常完成，其取走之廣播隨之遺失(同傳遞為至多一次)；通訊物件不支援者(例如WConverhpClient 2.1.7以前)，該請求照常完成或重試並發出其自身之error，惟其結果不派發。中止只及於本套件之輪詢請求，同一事件物件上之其他呼叫不受影響；於監聽器內呼叫clearBroadcast時，該次派發(含通訊物件之error事件)之其餘監聽器仍會收到該事件；停止後之監聽器拋錯以診斷輸出輸出(見opt.logDetail、opt.funLog)。error事件之內容一律為{ msg, err }，msg為描述字串、err為原因(原始錯誤或出錯之值)；本套件之error於派發當下無error監聽者時改以診斷輸出輸出(預設為console.error只輸出固定標籤與安全摘要{ src, errType, errCode }，不含err之值——其可能含token或使用者識別，例如opt.getToken所拋之值或不合協定之回應原值；opt.logDetail為true時輸出遮罩後之細節，opt.funLog給予時只交給它；error事件之內容仍為原值{ msg, err }、不遮罩，使用端自行輸出時須自行處理)；監聽器之同步拋錯不會使行程崩潰，改以error事件通知，內容為{ msg: 'listener of event[x] error', err }(x為事件名、err為所拋之值)；無error監聽者、停止後、或拋錯者本身為error監聽器時，該拋錯改以診斷輸出輸出(label為[w-serv-broadcast] listener of event[x] error，摘要含src為'listener'與name為事件名，不含所拋之值)，監聽器拋錯而error監聽器亦拋錯時，後者亦以診斷輸出輸出(x為error)。惟依EventEmitter規範，同一次派發中先拋錯之監聽器會中止該次派發，其後之監聽器不再被呼叫；async監聽器之reject不被攔截，須由監聽器自行處理
 * @example
 *
 * import WConverhpClient from 'w-conver-hapi/src/WConverhpClient.mjs'
 * import WServBroadcastClient from './src/WServBroadcastClient.mjs'
 *
 * let opt = {
 *     url: 'http://localhost:8080',
 *     apiName: 'api',
 * }
 *
 * //instWConverClient
 * let instWConverClient = new WConverhpClient(opt)
 *
 * //instWConverClient, 伺服端注入verifyPolling驗證輪詢之身分時, 以getToken提供token:
 * //instWConverClient = new WServBroadcastClient(instWConverClient, { getToken: () => localStorage.getItem('token') })
 * instWConverClient = new WServBroadcastClient(instWConverClient)
 *
 * instWConverClient.on('broadcast', function(data) {
 *     console.log(`broadcast`, data)
 * })
 * instWConverClient.on('openOnce', function() {
 *     console.log(`openOnce`)
 * })
 * instWConverClient.on('open', function() {
 *     console.log(`open`)
 * })
 * instWConverClient.on('missed', function() {
 *     console.log(`missed`) //廣播可能已遺失, 以廣播維持狀態者於此重新取得完整狀態
 * })
 * instWConverClient.on('error', function(err) {
 *     console.log(`error`, err)
 * })
 *
 */
function WServBroadcastClient(instWConverClient, opt = {}) {

    //check, 須為可輪詢之通訊物件: 未給、非事件物件或無execute函數者永遠無法輪詢, 故於建構時即拋錯
    //why: 原於未給時改用evem建立之事件物件, 其無execute, 輪詢計時器每次呼叫皆失敗(修正前更於計時器內拋錯而使行程崩潰)
    //沒有自有可列舉鍵而具所需函數者(方法在原型上之類別實例)亦為有效, 見checkEmitter
    if (!iseobj(instWConverClient) && !checkEmitter(instWConverClient, ['emit', 'on'])) {
        throw new Error(`instWConverClient is not an effective object`)
    }
    //on為使用端監聽本套件事件所需, 一併檢查
    if (!isCallbackFun(instWConverClient.emit) || !isCallbackFun(instWConverClient.on)) {
        throw new Error(`instWConverClient is not an EventEmitter`)
    }
    if (!isCallbackFun(instWConverClient.execute)) {
        throw new Error(`instWConverClient.execute is not a function`)
    }
    //AbortController, 停止時中止在途之輪詢所需(見clearBroadcast); 於配置任何資源之前檢查, 缺者以描述性錯誤拋出(同上列檢查)
    if (typeof AbortController !== 'function') {
        throw new Error(`AbortController is not available`)
    }

    //rd, 選項讀取器: 全部選項皆由此讀取, 不直接讀opt; 給了而無效者取預設, 惟getToken與身分驗證有關, 給錯即拋錯
    let rd = getOptReader('w-serv-broadcast WServBroadcastClient', opt, { keys: OPT_KEYS, known: OPT_KEYS })

    //diag, 診斷輸出(wsemi之getDiag, 見genDiag): opt.logDetail與opt.funLog只取值, 給錯者視為未給而不拋錯, 本套件之診斷輸出一律經diag, 不直接呼叫console
    //remember為記住token之函數(getToken所得), 使細節輸出中之token遮罩
    let { diag, remember } = genDiag(checkOptLog(rd))

    //getToken, 使用端提供之token取得函數(sync或async皆可), 未給(undefined或null)時輪詢輸入不帶token; 於配置任何資源之前檢查
    //why 給了非函數者拋錯: 使用端以為輪詢已帶token而實際未帶, 伺服端驗證鉤子拒絕後每輪失敗卻難以追查; opt本身非一般物件者亦由此拋出
    let getToken = rd.strict('getToken', null, isCallbackFun, 'a function')

    //pollToken, 供輪詢取得token之函數(見genPollToken), 所得恆為字串; 未給getToken者為null
    //給了而不可用之值於opt.debug為true時提示(每行程一次, 不含值), undefined與null為沒有token之正常表示(例如尚未登入)而不提示
    let pollToken = null
    if (getToken !== null) {
        pollToken = genPollToken(getToken, (v) => {
            let token = cvToken(v)
            remember(token)
            if (token === '' && v !== '' && v !== undefined && v !== null) {
                rd.warn('getToken', 'a function that returns or resolves to a string or a finite number', 'an empty token')
            }
            return token
        })
    }

    //tokenTimeoutMs, 每輪取得token之時限, 1至計時器上限之整數, 無效取預設(讀法同伺服端之checkTimeoutMs)
    let tokenTimeoutMs = rd.int('tokenTimeoutMs', 10000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')

    //timePolling, 1至計時器上限之整數(數字字串轉為數值), 無效取預設
    //why: 0使每次計時器觸發即輪詢; 超過計時器上限者Node會改為1ms而密集輪詢(TimeoutOverflowWarning); 原以ispint判定而收'0x10', 成為每16ms輪詢
    let timePolling = rd.int('timePolling', 2000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')

    //clientId, 通訊物件上自訂者, 不合者視為未給(判定同伺服端, 見checkClientId)而隨機產生, opt.debug為true時提示一次(不含值)
    //why 以name另建讀取器: clientId不在opt內, 提示須指向instWConverClient.clientId
    //以存取器交給讀取器: 讀取發生於讀取器內, 通訊物件之clientId讀取即拋錯者視為未給(同各選項), 不中斷建構; 讀取器只讀一次
    let rdInst = getOptReader('w-serv-broadcast WServBroadcastClient', {
        get clientId() {
            return get(instWConverClient, 'clientId')
        },
        debug: rd.debug,
        funLog: rd.funLog,
    }, { name: 'instWConverClient' })
    let clientId = rdInst('clientId', null, checkClientId, 'a string of 1 to 128 characters', 'a random value')
    if (clientId === null) {
        clientId = genID() //供伺服器識別真實連線使用者
    }

    //trace, 觀察回調(opt.onTrace), 未給或非函數時為null
    let trace = getTrace({ onTrace: rd('onTrace', null, isfun, 'a function', 'none') })

    //eeEmit, 派發、停止閘門與error事件格式見genEeEmit
    let cleared = false
    let eeEmit = genEeEmit(instWConverClient, { isCleared: () => cleared, diag, trace })

    //ac, 本實體輪詢請求之中止控制器: 停止時中止在途之輪詢請求(通訊物件支援execute之opt.signal者, 例如WConverhpClient 2.1.8起)
    //why: 原只丟棄在途之結果, 通訊物件於停止後仍退避重試並發出其error, 行程待其結束; 每實體一個, 只交給本套件之輪詢
    let ac = new AbortController()

    //isValidRes, 輪詢回應須為陣列且元素皆為具字串mode之物件(本套件伺服端之回覆形狀), mode非broadcast與mark者略過(向前相容)
    //why: 原只要execute有resolve即視為已連線, 非陣列者略過而不報錯, 例如同一事件物件上其他監聽代為回應時, 前端收不到推播亦無error
    //逐一以索引檢查: every會跳過陣列之空洞而視為合格, 其後之takeMark與派發則逐項取用
    let isValidRes = (res) => {
        if (!isarr(res)) {
            return false
        }
        for (let i = 0; i < res.length; i++) {
            if (!isobj(res[i]) || !isestr(res[i].mode)) {
                return false
            }
        }
        return true
    }

    //clearBroadcast, 停止並釋放, 可重複呼叫; 先指派再起輪詢計時器, 指派失敗(例如通訊物件不可擴充)時不殘留計時器
    let t = null
    let tFirst = null
    let pmTokenStop = null //取得token期間供停止時結算者, 見fetchToken
    let clearBroadcast = () => {
        if (cleared) {
            return
        }
        cleared = true
        clearTimeout(tFirst) //首輪尚未觸發者不再發出; 已觸發或尚未排定者無作用
        if (t !== null) {
            clearInterval(t)
            t = null
        }
        //中止在途之輪詢請求, 須於cleared = true之後: 中止所致之拒絕以微任務送達, 由下方之停止判斷略過
        ac.abort()

        //結束取得token之等待: 時限計時器隨即清除(不等getToken; 否則行程會被多撐住至多一個時限), 其結果由fetchToken之呼叫端以停止判斷略過
        if (pmTokenStop !== null) {
            pmTokenStop.resolve()
        }

        //stop, 停止後最後一個通知(此後除進行中之派發外不再通知)
        if (trace) {
            trace('stop', { inflight: execIng })
        }
    }
    instWConverClient.clearBroadcast = clearBroadcast

    //failPolling, 輪詢失敗之單一出口: 轉為未連線並通知
    let connFirst = false
    let connIng = false
    let execIng = false
    let failPolling = (err) => {
        connIng = false
        eeEmit('error', { msg: '[sys:polling] error', err })
    }

    //mark, 所知之記號(由伺服端告知, 未知為空字串), 每輪帶於輪詢輸入: 伺服端據以判斷本前端之佇列是否已重建、前次取走之訊息是否沒有送達
    let mark = ''

    //takeMark, 自合格回應記下記號, 回傳廣播是否可能遺失: 伺服端判定者, 或已連線而至今才首次得知記號者(原伺服端不支援記號而已換為支援者, 其間之廣播可能遺失); data.mark不是非空字串者略過該則, 不改所知之記號
    let takeMark = (res) => {
        let missed = false
        each(res, (r) => {
            if (r.mode !== 'mark') {
                return
            }
            let m = get(r, 'data.mark')
            if (!isestr(m)) {
                return
            }
            if (get(r, 'data.missed') === true || (connFirst && mark === '')) {
                missed = true
            }
            mark = m
        })
        return missed
    }

    //fetchToken, 取得token, 回傳promise且永不reject: { ok: true, token }或{ ok: false, err }; 因停止而結束者之值不使用(呼叫端先判斷是否已停止)
    //getToken(經pollToken)同步呼叫, 其結果先轉為不會reject之值才競速, 故最後之catch只對應逾時, err為固定訊息(不含使用端之值); 同步執行者無法中斷, 時限對其無效
    //逾時後才得到之結果由競速捨棄(reject不成為未處理之rejection), 惟得到之token仍記住(見pollToken): 其後之錯誤可能含該字串, 診斷輸出之細節中須遮罩為***
    //pmTokenStop每輪各一個, 不共用長壽之Promise(競速會在其上逐次累積回呼); 先於呼叫getToken建立, 其內呼叫clearBroadcast者亦能結束等待
    let fetchToken = () => {
        pmTokenStop = genPm()
        let pmToken = new Promise((resolve) => {
            resolve(pollToken())
        })
            .then((token) => {
                return { ok: true, token }
            }, (err) => {
                return { ok: false, err }
            })
        return pmTimeout(Promise.race([pmToken, pmTokenStop]), tokenTimeoutMs)
            .catch(() => {
                return { ok: false, err: new Error('getToken timeout') }
            })
    }

    //execPolling, 對通訊物件發出一次輪詢請求: 進度回呼不取參數, 通訊物件不帶參數呼叫亦不拋錯; 第4參數帶本實體之signal, 停止時中止(不支援opt.signal之通訊物件忽略之)
    //觀察回調(onTrace)於內部事件當下同步呼叫, 使用端可能於回調內呼叫clearBroadcast: 每個trace之後、其後之動作之前判斷是否已停止(見tick), 已停止者不發出
    //  只有onTrace回調能在此處之同步區段內使cleared改變(同步區段內無其他使用端程式), 故判斷置於trace區塊內, 未給onTrace者不增加任何呼叫
    //  已停止者回傳已結算為null之Promise: 呼叫端之.then以停止判斷略過(同取得token期間已停止者), 不呼叫通訊物件之execute
    let nRound = 0
    let execPolling = (input) => {
        if (trace) {
            trace('request', { n: nRound, token: haskey(input, pollingTokenKey) })
            if (cleared) {
                return Promise.resolve(null)
            }
        }
        return instWConverClient.execute('[sys:polling]', input, () => {}, { signal: ac.signal })
    }

    //pollOnce, 一輪輪詢, 回傳通訊物件execute之結果(未回傳Promise者由呼叫端之.then拋錯並以失敗通知)
    //未給getToken: 同步發出, 輸入恰為{ clientId, mark }
    //給了getToken: 先取得token(見fetchToken; 拋錯、reject或逾時即該輪失敗, 由呼叫端以輪詢失敗通知, 不發出輪詢), 放於固定鍵後發出; token恆為字串(見cvToken)
    //取得token期間已停止者不發出輪詢(其後之結果由呼叫端之停止判斷略過); request之觀察回調內停止者亦不發出(見execPolling, 回傳null)
    let pollOnce = () => {
        if (pollToken === null) {
            return execPolling({ clientId, mark })
        }
        return fetchToken()
            .then((r) => {
                if (cleared) {
                    return null
                }
                if (!r.ok) {
                    throw r.err
                }
                let pmExec = execPolling({ clientId, mark, [pollingTokenKey]: r.token })

                //check, execute未回傳Promise者視為輪詢失敗(同未給getToken時.then拋錯之處置): 外層Promise會吸收非Promise之回傳值而使其被當成回應
                if (pmExec === null || pmExec === undefined || !isfun(pmExec.then)) {
                    throw new TypeError('instWConverClient.execute did not return a Promise')
                }
                return pmExec
            })
    }

    //tick, 一輪輪詢: 建構後立即之首輪與輪詢計時器皆經此
    let tick = () => {

        //check
        if (execIng) {
            if (trace) {
                trace('tick', { n: nRound, skipped: true })
            }
            return
        }
        execIng = true
        nRound++
        let n = nRound
        if (trace) {
            trace('tick', { n, skipped: false })

            //check, tick回調內停止者本輪不發出(不呼叫getToken、不發出請求、不通知request與result), 同步收尾
            //不變式: execIng為true若且唯若有已開始而尚未收尾之輪(其收尾為下方之finally或catch, 或本處之早退); 早退者須自行解除, 否則其後無人解除
            if (cleared) {
                execIng = false
                return
            }
        }

        //execute, 以try包住: execute同步拋錯(例如通訊物件無execute)或未回傳Promise時, 於計時器回呼內即成uncaughtException而使行程崩潰, 故改以error事件通知
        //發出方式(進度回呼、第4參數signal、getToken)見execPolling與pollOnce
        try {
            pollOnce()
                .then(function(res) {
                    // console.log('polling res', res)

                    //check, 停止後才回到之結果(含中止所致之拒絕)不處理
                    if (cleared) {
                        return
                    }

                    //check, 不合協定之回應視為輪詢失敗, 不視為已連線
                    if (!isValidRes(res)) {
                        if (trace) {
                            trace('result', { n, ok: false, reason: 'invalid' })
                        }
                        failPolling(res)
                        return
                    }

                    if (trace) {
                        trace('result', { n, ok: true, reason: 'ok', msgs: res.filter((r) => r.mode !== 'mark').length })
                    }

                    //takeMark, 於派發之前即記下記號
                    let missed = takeMark(res)

                    //connFirst
                    if (connFirst === false) {
                        connFirst = true
                        eeEmit('openOnce')
                    }

                    //connIng
                    if (connIng === false) {
                        eeEmit('open')
                    }
                    connIng = true

                    //missed, 先於本次回覆之broadcast; 尚無所知之記號者(例如首次連線)伺服端不會判為遺失
                    if (missed) {
                        eeEmit('missed')
                    }

                    //broadcast, 只派發mode為broadcast者
                    each(res, (r) => {
                        // console.log('polling r', r)
                        if (r.mode === 'broadcast') {
                            eeEmit('broadcast', get(r, 'data', null))
                        }
                    })

                })
                .catch(function (err) {
                    // console.log('polling err', err)

                    //check, 停止後才回到之結果(含中止所致之拒絕)不處理
                    if (cleared) {
                        return
                    }

                    if (trace) {
                        trace('result', { n, ok: false, reason: 'error' })
                    }
                    failPolling(err)
                })
                .finally(() => {
                    execIng = false
                })
        }
        catch (err) {

            //check, 於通訊物件之execute內停止而後同步拋錯(或未回傳Promise)者不通知, 同停止後才回到之結果; 仍須收尾
            if (!cleared) {
                if (trace) {
                    trace('result', { n, ok: false, reason: 'error' })
                }
                failPolling(err)
            }
            execIng = false
        }

    }

    //tFirst, 建構完成後立即輪詢一次, 其後依timePolling之週期輪詢
    //why: 原只以setInterval起輪詢, 第一次輪詢須等滿一個週期(預設2000ms), openOnce與使用端其後之初始化(例如取得函數清單、資料同步)皆延後一個週期
    //以setTimeout(…, 0)而非於建構子內同步呼叫: new之後才掛上之監聽(openOnce、error等)仍收得到首輪之事件, onTrace之start亦先於首輪
    tFirst = setTimeout(tick, 0)

    //setInterval
    t = setInterval(tick, timePolling)

    //start, 計時器已建立
    if (trace) {
        trace('start', { ms: timePolling })
    }

    return instWConverClient
}


export default WServBroadcastClient
