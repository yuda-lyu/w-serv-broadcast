import get from 'lodash-es/get.js'
import map from 'lodash-es/map.js'
import evem from 'wsemi/src/evem.mjs'
import cloneData from 'wsemi/src/cloneData.mjs'
import iseobj from 'wsemi/src/iseobj.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import genID from 'wsemi/src/genID.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import alive from 'wsemi/src/alive.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import genEeEmit, { flushFinals } from './genEeEmit.mjs'
import { checkOptLog, genDiag } from './genDiag.mjs'
import checkClientId from './checkClientId.mjs'
import checkEmitter from './checkEmitter.mjs'
import pollingTokenKey from './pollingTokenKey.mjs'


//OPT_KEYS, 本端宣告之選項: 建構時依序各讀取一次, 其後opt被改寫不影響; opt.debug為true時, 其外之鍵由getOptReader提示
const OPT_KEYS = ['verifyPolling', 'checkTimeoutMs', 'maxClients', 'onTrace', 'logDetail', 'funLog']

//TOKEN_LEN_MAX, 輪詢輸入之token(__sysToken__)字串之長度上限(以length計): token會記入遮罩清單而留存, 其長度須有界
//  Node之請求標頭總量預設上限為16KB, 同一token若亦放於標頭, 超過者本即送不出
const TOKEN_LEN_MAX = 16384

//FULL_NOTICE_PRUNES, 在線數已滿之彙總通知, 兩則之間至少相隔之修剪次數(修剪為每秒一次)
const FULL_NOTICE_PRUNES = 60


//genQueue, 建立一個前端之佇列: id為本佇列之隨機識別, n為已取走之批數, msgs為尚未取走之訊息
let genQueue = () => {
    return { id: genID(), n: 0, msgs: [] }
}


//getMark, 佇列當下之記號(隨機識別加已取走之批數): 佇列重建或取走訊息即改變, 只作相等比較, 前端不解讀其內容
let getMark = (q) => {
    return `${q.id}|${q.n}`
}


//copyData, 供broadcast與getMessages複製資料: 無法複製者(例如巢狀過深而堆疊溢位、屬性讀取即拋錯)拋固定訊息之錯誤, 原因放於cause
//  輪詢取走者與交給verifyPolling之輸入不用本函數: 其失敗由failPoll以error事件通知, err為原錯誤
let copyData = (v) => {
    try {
        return cloneData(v)
    }
    catch (err) {
        throw new Error('invalid data: must be a value that can be copied', { cause: err })
    }
}


/**
 * 伺服器端之資料控制與廣播器
 *
 * 身分驗證責任：本套件不驗證身分(token)，只於輪詢([sys:polling])之任何副作用之前呼叫使用端注入之opt.verifyPolling；未注入時任何能通過通訊層(例如WConverhpServer之verifyConn)者皆可輪詢，即取得其後之全部廣播(含部署方broadcast之內容)並建立在線身分與佇列，未注入時之預設為放行，並於啟動時提示一次(見opt.verifyPolling)。使用端須自行完整驗證——verifyConn驗連線之token(含本系統使用者存在、啟用、部署方授權)；verifyPolling驗輪詢之身分(須同等完整，反查執行身分即驗證身分，不可只解碼或只查id，並自行決定空身分是否放行，另須檢查clientId歸屬該身分)；應用端自行註冊之其他execute監聽(各函數)與資料授權各自把關，含函數層級之角色或成員檢查。
 *
 * @class
 * @param {Object} instWConverServer 輸入通訊服務實體物件，須為具emit、on、off函數之eventemitter3事件物件(例如wsemi之evem所建立者)，可使用例如WConverhpServer等建立；emit、on、off可繼承而來，故方法全在原型上之類別實例(沒有自有可列舉鍵)亦為有效；有自有可列舉鍵之物件而emit、on或off缺少或不是可用之函數(generator函數(async與sync)亦不可)時於建構時拋錯(instWConverServer is not an EventEmitter)，且不留下任何計時器與監聽；未給或非有效物件(例如空物件、陣列、數字、函數)時改以evem建立不連線之事件物件(各選項皆檢測完後印出提示，選項給錯而拋錯者不印)，可由emit('execute', func, input, pm)手動驅動。同一事件物件只能建立一個本伺服器，重建前須先呼叫clearBroadcast，其後可立即重建，不必等待：前一個本伺服器停止時補發而尚未送達之clientLeave與clientChange，於建構時先同步送出(內容、次序與次數不變)，才掛載新者；故重建後才掛上之監聽不會收到前者之事件，重建前已掛者照常收到(於new返回之前)。選項給錯而建構拋錯者不先送出，照原時點送達
 * @param {Object} [opt={}] 輸入設定物件，預設{}，undefined與null視為未給；須為一般物件，給了類別實例、陣列、字串、函數等時於建構時拋錯(invalid opt: must be a readable object)。各選項只於建構時讀取一次，其後改動opt不影響
 * @param {Boolean} [opt.debug=false] 輸入是否提示給錯之選項，預設false。恰為true時，給了而無效致取預設之鍵與未宣告之鍵(例如拼錯鍵名)各提示一次(同一鍵每行程只提示一次；每行程合計最多提示256種，與同行程其他使用wsemi之套件共用此數，滿後之新種類不再提示)，提示只含鍵名與種類描述、不含值；有給有效之opt.funLog時交給它，否則以console.warn輸出
 * @param {Function} [opt.verifyPolling=null] 輸入輪詢之身分驗證鉤子函數(sync或async皆可)，由使用端注入，預設null：不驗證，任何能通過通訊層者皆可輪詢(風險見上方「身分驗證責任」)，並於啟動時提示一次(no verification is set…，不受opt.debug與opt.logDetail影響；有給opt.funLog時交給它，否則以console.warn輸出)。給予函數時，每次[sys:polling]於任何副作用(建立佇列、建立或刷新在線身分、取出訊息、發出clientEnter等事件)之前呼叫，傳入該次輪詢之輸入物件之複本(深複製；含clientId、前端所知之記號mark〔字串，供本套件判斷廣播是否可能遺失，見回傳之說明，鉤子不須檢查；舊版前端不帶〕、前端opt.getToken放於固定鍵__sysToken__之token，及使用端自行放入之其他欄位，鉤子對它之改動不影響本套件)；回傳(或resolve，thenable亦以Promise規則吸收)嚴格true才放行，其他值(含看似為真之值，例如1、'user-1'、{})、拋錯、reject或逾時一律拒絕：以固定訊息'[sys:polling] permission denied'拒絕該次輪詢(訊息不含拒絕原因，原因只經error事件供稽核)，不建立或刷新任何狀態(已在線者之佇列亦不取出)，並發error事件(內容見回傳之說明)。鉤子須於opt.checkTimeoutMs內結算，逾時即拒絕，其後才得到之結果一律捨棄；同步執行之鉤子無法中斷，時限對其無效。clientId取自輪詢到達當下之同一份複本，驗證期間原輸入物件被他人改動(例如同一事件物件上其他execute監聽共用同一輸入)不影響檢查之值與使用之值；輪詢之回覆(含拒絕)於鉤子結算後非同步送出(未提供時為同步回覆)，故同一事件物件上於本套件之後註冊、且對[sys:polling]同步回應之監聽(例如對所有函數名皆回應invalid token之資料通道)會先結算該請求而使輪詢失敗，此類監聽須略過[sys:polling](不回應)。鉤子須自行驗證token是否有效、使用者是否存在且啟用、部署方是否授權，並檢查clientId歸屬該身分(clientId由前端自訂，須唯一，否則與他人互相取走訊息)。clientId歸屬之檢查與綁定須於鉤子最後一個await之後同步完成，隨即回傳true：檢查之後再等待者，等待期間歸屬可能已改變。鉤子回傳true後仍可能因已逾時、在線數已滿、已停止或該clientId於驗證期間已重新在線而不放行，此時沒有對應之clientEnter與clientLeave，故只靠clientLeave解除綁定者，其綁定可能一直留存，綁定紀錄須自有清理；clientLeave送達時該clientId可能已重新在線(見回傳之說明)，據以解除綁定者須先以hasClient確認。鉤子只在輪詢到達時才被呼叫：前端之opt.getToken失敗或逾時(見前端之opt.tokenTimeoutMs)之該輪不發出輪詢，持續如此者伺服端只見其逾時離線。clientId或token之長度不合、在線數已滿者先於鉤子被拒絕，不呼叫鉤子；clearBroadcast時在途之驗證立即結束，該次輪詢以'[sys:polling] stopped'拒絕，鉤子其後之結果捨棄，不建立任何狀態、不發任何事件。給了非函數(undefined與null除外；generator函數(async與sync)亦不可)或讀取即拋錯時，於建構時拋錯(invalid opt.verifyPolling: must be a function)，不靜默放行
 * @param {Integer} [opt.checkTimeoutMs=10000] 輸入每次呼叫opt.verifyPolling之時限正整數，單位為毫秒ms，預設10000，數字字串亦可，須在1至2147483647(計時器上限)之內，無效值取預設。逾時即拒絕該次輪詢(回前端之訊息同其他拒絕)並發error事件。等待驗證之輪詢筆數不設上限(驗證中者不占opt.maxClients之名額)，每筆之輸入複本至多保留此時間，故值越大同時留存者越多，其筆數由部署方以通訊層之限流與訊息大小上限控制；大於在線逾時(固定10秒)者，已在線者可能於驗證期間離線，見回傳之說明
 * @param {Integer} [opt.maxClients=10000] 輸入同時在線之前端數上限正整數，預設10000，數字字串亦可，須在1至2147483647之內，無效值取預設。已達上限時，新的clientId以'[sys:polling] too many clients'拒絕，不建立任何狀態；已在線者不受影響，前端離線後名額即釋出。以驗證放行者計，驗證中者不占名額。被拒者不逐次通知，彙總為error事件(內容見回傳之說明)
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，格式為(e)=>{}，預設null(未給或非函數時不組事件物件，行為、時序與效能同未提供；給了非函數或讀取即拋錯者視為未給，opt.debug為true時提示一次)，供測試與診斷以事件(而非等待毫秒)同步。於內部事件發生當下、狀態改完之後同步呼叫，故回調內所見之hasClient、getClients與getMessages一致，e為凍結之事件物件{ type, ... }(欄位皆為原始值)；回調不帶接收者呼叫，其同步拋錯與回傳之rejection皆忽略，不影響廣播與在線偵測，回傳值不使用。type有：alive(在線偵測wsemi之alive所轉交之事件，evType為其type：'enter'或'leave'〔key為clientId，now為該事件後之在線數，早於本套件clientEnter或clientLeave之排定〕、'tick'〔每次偵測佇列，size為偵測前之數量〕、'stop'〔佇列已空而停止偵測〕，在線逾時固定10秒、偵測間隔固定50毫秒)、prune(修剪佇列之計時器〔每1秒〕每次觸發，queues為修剪後之佇列數，removed為本次移除之佇列數)、emit(本套件事件已排定於1ms後派發，name為事件名，final為是否為停止時之補發)、deliver(事件已派發而監聽器皆已呼叫完，name為事件名，final同上，ok為監聽器是否皆未拋錯；補發者於同一事件物件重建時提前送出，亦通知停止之該實體)、report(本套件改以error事件或診斷輸出〔console.error或opt.funLog〕通報：src為'listener'〔監聽器拋錯，name為其事件名；監聽器拋錯而error監聽器亦拋錯時，先通知後者〔name為'error'、via為'console'〕再通知原事件之通報〔via為'event'〕〕或'error'〔本套件自發之error於無error監聽者〕，msg為其描述字串，via為'event'或'console')、stop(clearBroadcast首次呼叫完成，final為已排定補發clientLeave之客戶端數)。停止後除停止當下已在進行之那次派發與補發事件之deliver、report外不再通知；停止前已排定而於停止後被閘門丟棄之事件不通知
 * @param {Boolean} [opt.logDetail=false] 輸入診斷輸出是否還原為遮罩後之細節(供除錯)，預設false。本套件之診斷輸出(error事件無監聽者時之error、停止後或error監聽器之監聽器拋錯、建構與啟動時之提示)一律經wsemi之getDiag：預設false時只輸出固定標籤與安全摘要{ src, name, fn, reason, errType, errCode }(各則只含其有者)，不含值(err可能含token或使用者識別)；true時console輸出遮罩後之細節(憑證樣式與本實例見過之輪詢token〔輸入之__sysToken__，最近64個〕皆遮罩為***)。給了非布林值或讀取即拋錯者視為未給、取預設，opt.debug為true時提示一次
 * @param {Function} [opt.funLog=null] 輸入診斷輸出函數，格式為(label, safe, detail)=>{}，預設null。給予時診斷輸出只交給它(不寫console，logDetail不作用)，detail為遮罩後之細節；其同步拋錯與回傳之rejection皆吞下，不影響本套件；帶屬性noDetail===true者只以(label, safe)呼叫。給了非函數或讀取即拋錯者視為未給、取預設(寫console)，opt.debug為true時提示一次
 * @returns {Object} 回傳事件物件，可監聽clientEnter、clientLeave、clientChange、error事件，並保留instWConverServer原有之execute、upload、download、handler事件；另掛載broadcast、getClients、hasClient、getMessages、clearBroadcast函數。hasClient(clientId)回傳該clientId是否在線之布林(與getClients所列者一致，含剛輪詢而尚未發出clientEnter者；於opt.onTrace之回調內亦然，alive〔evType為leave〕之回調內離線者已為false)，不複製在線資料，成本與在線數無關；不是有效clientId之值與停止後皆回傳false，不拋錯。本套件只處理函數名為[sys:polling]之execute，其他函數名須由應用端自行註冊execute監聽並回應，否則該請求懸置至前端逾時；本套件之execute監聽須先於「對所有函數名皆回應」之監聽註冊，否則輪詢由該監聽回應。輪詢之clientId須為長度1至128之字串(長度皆以UTF-16碼元計，即JavaScript之length，例如一個表情符號多為2以上)，內容不限(含__proto__、constructor、含.或[]者皆為一般識別)，回覆一律為陣列；不合者拒絕該次輪詢([sys:polling] invalid clientId)，不發事件、不建立在線身分；輸入之__sysToken__為字串且長度大於16384者同樣拒絕([sys:polling] invalid token)。clientEnter與clientLeave帶(clientId, data)，data恆為{ clientId }(getClients所回傳各項之data亦同)，不含輪詢輸入之其他欄位，需要者於opt.verifyPolling內取得並自行保存；clientChange帶當前存活客戶端數量(含剛輪詢而尚未發出clientEnter者)。broadcast以呼叫當下之值(複製)廣播給當前在線之客戶端，各客戶端輪詢取得者各為一份複本(改動它不影響其他客戶端尚未取走者與getMessages)，data須能以JSON表示(通訊服務另支援之位元組值亦可)：undefined送達為null，陣列之空洞不保留；不能序列化者，同批廣播於輪詢時遺失。data無法複製者(例如巢狀過深)，broadcast拋錯(訊息固定為invalid data: must be a value that can be copied，原因放於cause)，該次不進入任何佇列，其他廣播不受影響；沒有在線客戶端時亦會拋錯，停止後則不會(broadcast已無作用)。在線逾時固定10秒，傳遞為至多一次：客戶端兩次成功輪詢之間隔達10秒時視為離線並丟棄其未取走之廣播，回覆送不到(例如不可序列化之data、傳輸失敗)時同批之廣播遺失。廣播可能遺失時由前端之missed事件得知：每個佇列有一個記號，佇列重建(離線逾時後重新輪詢、伺服端重啟)或取走訊息時即改變；前端每輪於輸入之鍵mark帶其所知者(未知為空字串)，不同於本次取走前之記號者即判為可能遺失，與本次取走後之記號不同或判為可能遺失者，回覆之首則為{ mode: 'mark', data: { mark, missed } }(mark為取走後之記號，missed為布林)，其餘情形回覆只含訊息；每輪皆比對，故告知之回覆遺失者於下一輪再告知。輸入之mark不是字串者(例如不帶記號之舊版前端)回覆只含訊息；前端所給之值只作相等比較，不留存、不輸出。佇列與記號在本行程之記憶體內，有多個伺服端行程時須使同一前端之輪詢固定到同一行程，否則每次換行程皆判為可能遺失。偵測到客戶端離線(在線逾時)時，先刪除該clientId之佇列與其未取走之廣播，才發出clientLeave與clientChange(事件於其後約1ms脫勾派發)：故clientLeave發出時離線前之廣播已不在任何佇列(getMessages已無該離線前之佇列)，其後(含於clientLeave監聽內)以同一clientId輪詢者取得新的空佇列，取不到離線前之遺留廣播，離線後、重新輪詢前之廣播亦不進入舊佇列；使用端因此可於clientLeave解除clientId與身分之綁定，不致使他人其後以同一clientId取得離線者遺留之廣播。若同一clientId於偵測到離線後、clientLeave派發前(約1ms內)已重新輪詢，則getMessages所見為該次重新進入之新佇列(僅含離線後之廣播)，getClients與hasClient亦已含該clientId，此時不應解除其綁定。注入opt.verifyPolling時，驗證在途而跨過離線者於放行時才取用佇列：該clientId其間未重新在線者照常放行(取得新的空佇列)；其間已重新在線者(可能已改由他人使用)以[sys:polling] permission denied拒絕並發error事件，不取用其佇列、不刷新其在線身分，前端下一輪照常輪詢。clearBroadcast停止時補發之clientLeave，發出時佇列同樣已清空(停止為終態，其後不再處理輪詢)，於同一事件物件重建者則於重建時提前送出(見參數instWConverServer)。clearBroadcast為停止並釋放：清除本套件之計時器與在線偵測(行程可立即結束)、移除所掛之execute監聽(停止後才到之輪詢由同一事件物件上其他execute監聽回應，無其他監聽時由通訊服務立即拒絕，另有不回應[sys:polling]之監聽時懸置至前端逾時)、以[sys:polling] stopped拒絕停止當下驗證在途之輪詢(不等鉤子結算)與於同一次execute派發中先註冊之監聽內停止者，並對已送達clientEnter而尚未送達clientLeave之客戶端補發clientLeave與clientChange使進出成對；停止前已排定而尚未送達之事件不再派發，補發之後不再派發本套件之事件，惟呼叫當下那次派發之其餘監聽器仍會收到；停止後之監聽器拋錯(含補發事件之監聽器)以診斷輸出輸出(見opt.logDetail、opt.funLog)；停止後broadcast無作用、getClients回傳[]、hasClient回傳false、getMessages回傳{}，可重複呼叫。getMessages回傳以clientId為鍵之一般物件(複製；無法複製時拋錯同broadcast，佇列不變)。error事件之內容一律為{ msg, err }，msg為描述字串、err為原因(原始錯誤或出錯之值)：輪詢處理失敗為{ msg: '[sys:polling] error', err }；注入opt.verifyPolling時，鉤子回傳非true而拒絕為{ msg: '[sys:polling] permission denied', err }(err為鉤子之回傳值)，鉤子放行而該clientId於驗證期間已離線並重新在線而拒絕為{ msg: '[sys:polling] permission denied', err: 'clientId re-entered during verification' }，鉤子本身拋錯或reject而拒絕為{ msg: '[sys:polling] verifyPolling error', err }(err為所拋之值)，鉤子逾時而拒絕為{ msg: '[sys:polling] verifyPolling (timeout) error', err }(err為逾時錯誤，其message為timeout[毫秒數ms])，每次被拒絕各發一則；在線數已達opt.maxClients而拒絕者不逐次發出，由每秒一次之修剪彙總為{ msg: '[sys:polling] too many clients', err: { maxClients, rejected } }(rejected為上次通知後被拒之輪詢次數，兩則至少相隔60次修剪)；本套件之error於派發當下無error監聽者時改以診斷輸出輸出(預設為console.error只輸出固定標籤與安全摘要{ src, errType, errCode }，不含err之值——其可能含token或使用者識別，例如opt.verifyPolling之回傳值或所拋之值；opt.logDetail為true時輸出遮罩後之細節，opt.funLog給予時只交給它；error事件之內容仍為原值{ msg, err }、不遮罩，使用端自行輸出時須自行處理)；監聽器之同步拋錯不會使行程崩潰，改以error事件通知，內容為{ msg: 'listener of event[x] error', err }(x為事件名、err為所拋之值)；無error監聽者、停止後、或拋錯者本身為error監聽器時，該拋錯改以診斷輸出輸出(label為[w-serv-broadcast] listener of event[x] error，摘要含src為'listener'與name為事件名，不含所拋之值)，監聽器拋錯而error監聽器亦拋錯時，後者亦以診斷輸出輸出(x為error)。惟依EventEmitter規範，同一次派發中先拋錯之監聽器會中止該次派發，其後之監聽器不再被呼叫；async監聽器之reject不被攔截，須由監聽器自行處理
 * @example
 *
 * import WConverhpServer from 'w-conver-hapi/src/WConverhpServer.mjs'
 * import WServBroadcastServer from './src/WServBroadcastServer.mjs'
 *
 * let opt = {
 *     port: 8080,
 *     apiName: 'api',
 *     pathStaticFiles: '.', //要存取專案資料夾下web.html, 故不能給dist
 *     verifyConn: () => {
 *         return true
 *     },
 * }
 *
 * //instWConverServer
 * let instWConverServer = new WConverhpServer(opt)
 *
 * //instWConverServer, 未提供verifyPolling時任何能通過verifyConn者皆可輪詢(啟動時會提示); 驗證輪詢之身分須注入verifyPolling(嚴格回傳true才放行), 前端以getToken放入token:
 * //instWConverServer = new WServBroadcastServer(instWConverServer, {
 * //    verifyPolling: async (input) => {
 * //        let userId = await getUserIdByToken(input.__sysToken__) //使用端自行完整驗證token, 並檢查input.clientId歸屬該身分
 * //        return userId !== ''
 * //    },
 * //})
 * instWConverServer = new WServBroadcastServer(instWConverServer)
 *
 * let n = 0
 * setInterval(() => {
 *     n++
 *     instWConverServer.broadcast(`n=${n}`)
 * }, 1500)
 *
 * instWConverServer.on('clientEnter', function(clientId, data) {
 *     console.log(`Server[port:${opt.port}]: clientEnter`, clientId, data)
 * })
 * instWConverServer.on('clientLeave', function(clientId, data) {
 *     console.log(`Server[port:${opt.port}]: clientLeave`, clientId, data)
 * })
 * instWConverServer.on('clientChange', function(numClients) {
 *     console.log(`Server[port:${opt.port}]: clientChange`, numClients)
 * })
 * instWConverServer.on('error', function(err) {
 *     console.log(`Server[port:${opt.port}]: error`, err)
 * })
 * instWConverServer.on('handler', function(data) {
 *     // console.log(`Server[port:${opt.port}]: handler`, data)
 * })
 *
 */
function WServBroadcastServer(instWConverServer, opt = {}) {

    //rd, 選項讀取器: 全部選項皆由此讀取, 不直接讀opt; 給了而無效者取預設, 惟verifyPolling與身分驗證有關, 給錯即拋錯
    let rd = getOptReader('w-serv-broadcast WServBroadcastServer', opt, { keys: OPT_KEYS, known: OPT_KEYS })

    //diag, 診斷輸出(wsemi之getDiag, 見genDiag): opt.logDetail與opt.funLog只取值, 給錯者視為未給而不拋錯, 本套件之診斷輸出一律經diag, 不直接呼叫console
    //remember為記住token之函數(輪詢輸入之__sysToken__), 使細節輸出中之token遮罩
    let { diag, remember } = genDiag(checkOptLog(rd))

    //check, 未給或非有效物件時改以evem建立不連線之事件物件(族內伺服端同型之設計: 可由emit手動驅動, 與前端之無法輪詢不同)
    //沒有自有可列舉鍵而具所需函數者(方法在原型上之類別實例)亦為有效, 見checkEmitter; 改用之提示於各選項皆檢測完後才輸出(見下), 建構因選項給錯而拋錯者不提示
    let useEvem = !iseobj(instWConverServer) && !checkEmitter(instWConverServer, ['emit', 'on', 'off'])
    if (useEvem) {
        instWConverServer = evem()
    }
    //check, 須具本套件會用到之emit、on、off, 於指派屬性、註冊監聽、建立計時器之前檢查
    //why: 缺on者會先建立計時器才拋錯而殘留, 缺off者於停止時才拋錯而釋放不完全, emit非函數者於第一次派發才失敗
    if (!isCallbackFun(instWConverServer.emit) || !isCallbackFun(instWConverServer.on) || !isCallbackFun(instWConverServer.off)) {
        throw new Error(`instWConverServer is not an EventEmitter`)
    }

    //verifyPolling, 使用端注入之輪詢身分驗證鉤子, 未給(undefined或null)時不驗證; 於指派屬性、註冊監聽、建立計時器之前檢查
    //why 給了非函數者拋錯: 使用端以為已驗證而實際靜默放行, 與預設拒絕之原則相反(誤設須立即可見); opt本身非一般物件者亦由此拋出
    let verifyPolling = rd.strict('verifyPolling', null, isCallbackFun, 'a function')

    //checkTimeoutMs, 每次驗證之時限, 1至計時器上限之整數, 無效取預設; 預設同在線期限
    let checkTimeoutMs = rd.int('checkTimeoutMs', 10000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')

    //maxClients, 同時在線之前端數上限, 無效取預設
    let maxClients = rd.int('maxClients', 10000, { min: 1, max: 2147483647 }, 'an integer from 1 to 2147483647')

    //broadcastMessages, 以clientId為鍵之佇列(見genQueue)
    //why 用Map: clientId為前端可控之字串, 一般物件加lodash get之路徑語意下, __proto__會改掉字典之原型而使全體廣播遺失, constructor、a.length、a[0]等會讀到非陣列
    let broadcastMessages = new Map()

    //trace, 觀察回調(opt.onTrace), 未給或非函數時為null
    let trace = getTrace({ onTrace: rd('onTrace', null, isfun, 'a function', 'none') })

    //各選項皆已檢測完, 提示已改用evem建立之事件物件
    if (useEvem) {
        diag('instWConverServer is not an effective object, and set instWConverServer to an EventEmitter')
    }

    //cleared, delivered(已送達使用端之clientEnter而尚未送達clientLeave之clientId, 供停止時補發)
    //why 以送達為準: 本套件之派發較在線偵測晚1ms, 以在線偵測之狀態補發會出現使用端未收到clientEnter卻收到clientLeave
    let cleared = false
    let delivered = new Set()

    //eeEmit, 派發、停止閘門與error事件格式見genEeEmit
    let eeEmit = genEeEmit(instWConverServer, {
        isCleared: () => cleared,
        diag,
        onDeliver: (name, args) => {
            if (name === 'clientEnter') {
                delivered.add(args[0])
            }
            else if (name === 'clientLeave') {
                delivered.delete(args[0])
            }
        },
        trace,
    })

    //ea, 在線偵測; 觀察回調轉交其事件(evType為alive之type)
    //leave須先刪除該clientId之佇列才通知觀察回調: alive之在線資料此時已刪, 若佇列尚在, 回調內所見之hasClient與getClients不一致, 且於回調內以同一clientId輪詢者會取走離線者之佇列
    let optAlive = {}
    if (trace) {
        optAlive.onTrace = ({ type, ...info }) => {
            if (type === 'leave') {
                broadcastMessages.delete(info.key)
            }
            trace('alive', { evType: type, ...info })
        }
    }
    let ea = alive(optAlive)

    //message, 交使用端之data恆為{ clientId }, 每次以新物件發出(監聽器改動它不影響在線資料)
    ea.on('message', function({ eventName, key, now }) {
        //console.log({ eventName, key, now })
        if (eventName === 'enter') {
            eeEmit('clientEnter', key, { clientId: key })
        }
        else if (eventName === 'leave') {
            //先刪除該clientId之佇列與訊息, 才發出clientLeave與clientChange: 使用端常於clientLeave解除clientId與身分之綁定, 若佇列留到之後才刪(原由修剪計時器於最多1秒後刪除), 他人於此期間以同一clientId輪詢即取得離線者遺留之廣播
            //離線者無在線身分, 其佇列本即無用; 此後以同一clientId輪詢者由poll建立新的空佇列
            //有觀察回調者已於通知之前刪除(見上), 不可於此再刪: 回調內以同一clientId重新輪詢者已建立新佇列
            if (!trace) {
                broadcastMessages.delete(key)
            }
            eeEmit('clientLeave', key, { clientId: key })
        }
        eeEmit('clientChange', now)
    })

    //回前端之固定訊息: msgDenied不隨拒絕原因而異(原因只經error事件供稽核)
    let msgClientId = '[sys:polling] invalid clientId'
    let msgToken = '[sys:polling] invalid token'
    let msgDenied = '[sys:polling] permission denied'
    let msgStopped = '[sys:polling] stopped'
    let msgFull = '[sys:polling] too many clients' //亦為彙總通知之error事件訊息

    //只用於error事件之訊息: 鉤子本身拋錯或reject、逾時, 以與鉤子明確回傳非true者(msgDenied)區分
    let msgVerifyErr = '[sys:polling] verifyPolling error'
    let msgVerifyTimeout = '[sys:polling] verifyPolling (timeout) error'

    //verifying, 在途之驗證, 供停止時逐一結束
    let verifying = new Set()

    //verify, 呼叫使用端之verifyPolling, 回傳promise且永不reject: { pass: true }或{ pass: false, msg, err }; 因停止而結束者之值不使用(呼叫端先判斷是否已停止)
    //嚴格true才放行, 其他值、拋錯(同步或非同步)、逾時皆拒絕; err為鉤子回傳或所拋之原值, 不讀其屬性(可為任何值)
    //executor同步執行, 故鉤子於onExecute內即被呼叫(早於任何副作用)
    //鉤子之結果先轉為不會reject之值才競速, 故最後之catch只對應逾時; 逾時後鉤子才得到之結果由競速捨棄, 不成為未處理之rejection
    let verify = (input) => {
        let pmStop = genPm() //每次驗證各一個, 不共用長壽之Promise(競速會在其上逐次累積回呼)
        verifying.add(pmStop)
        let pmHook = new Promise((resolve) => {
            resolve(verifyPolling(input))
        })
            .then((v) => {
                if (v === true) {
                    return { pass: true }
                }
                return { pass: false, msg: msgDenied, err: v }
            }, (err) => {
                return { pass: false, msg: msgVerifyErr, err }
            })
        return pmTimeout(Promise.race([pmHook, pmStop]), checkTimeoutMs)
            .catch((err) => {
                return { pass: false, msg: msgVerifyTimeout, err }
            })
            .finally(() => {
                verifying.delete(pmStop)
            })
    }

    //hasClient, 該clientId是否在線(含已放行而尚未派發clientEnter者); 佇列與在線身分同時建立與移除, 故以佇列判斷(與isFull同一來源), 不複製在線資料
    //鍵皆為已檢查之clientId, 故任何其他值皆得false而不拋錯; 停止後佇列已清空, 亦為false
    let hasClient = (clientId) => {
        return broadcastMessages.has(clientId)
    }

    //isFull, 該clientId為新前端而在線數已達上限, 以佇列數計
    let isFull = (clientId) => {
        return !hasClient(clientId) && broadcastMessages.size >= maxClients
    }

    //rejectFull, 因滿額而拒絕: 只計數, 由修剪計時器彙總通知(逐次發事件則事件數由遠端決定)
    let nRejected = 0 //上次通知後被拒之輪詢次數
    let nWait = 0 //距可再通知之修剪次數
    let rejectFull = (pm) => {
        nRejected++
        pm.reject(msgFull)
    }

    //noticeFull, 每次修剪呼叫一次: 有被拒者即通知, 兩則至少相隔FULL_NOTICE_PRUNES次修剪; 以修剪次數計, 不讀時鐘
    let noticeFull = () => {
        if (nWait > 0) {
            nWait--
        }
        if (nRejected > 0 && nWait === 0) {
            let rejected = nRejected
            nRejected = 0
            nWait = FULL_NOTICE_PRUNES
            eeEmit('error', { msg: msgFull, err: { maxClients, rejected } })
        }
    }

    //poll, 輪詢之全部副作用(取出訊息、建立佇列、建立或刷新在線身分、回覆)皆在此; 注入verifyPolling時須於驗證放行之後才呼叫
    //只留存clientId: 輸入之其他欄位(含token與記號)不交給在線偵測, 不進入clientEnter、clientLeave與getClients之data
    //不變式: 同一段在線期間沿用同一個佇列物件, 離線時刪除、重新進入時新建, 故物件之身分即該段在線期間之識別(供onExecute判斷驗證期間是否已重新進入), 不得換新物件
    //mark為前端所知之記號(未知為空字串), 非字串者(不帶記號之前端)回覆只含訊息
    //每輪比對、直到前端帶回正確記號為止皆告知, 不可只在佇列重建那次告知: 告知之回覆亦可能於途中遺失
    //比對與取走須於同一段同步流程: 同一前端可能有兩筆在途(通訊物件逾時而重試), 各以處理當下之佇列為準
    let poll = (clientId, mark, pm) => {

        //q
        let q = broadcastMessages.get(clientId)
        if (q === undefined) {
            q = genQueue()
            broadcastMessages.set(clientId, q)
        }

        //missed, 前端有所知之記號而不同於取走前者, 其廣播可能已遺失: 佇列已重建(離線逾時、伺服端重啟), 或前次取走之訊息沒有送達
        let missed = isestr(mark) && mark !== getMark(q)

        //polling messages, 取出後清空; 有取走者批數加一, 使該批沒有送達時由下一輪之記號得知
        //交出者為副本(複製法同broadcast): 訊息本體各佇列共用同一份, 直接交出時收到者改動它即改到其他前端尚未取走者; 先加批數再複製, 複製失敗者該批視同沒有送達
        let pms = q.msgs.splice(0)
        if (pms.length > 0) {
            q.n++
            pms = cloneData(pms)
        }

        //mark, 前端所知之記號不是取走後者(或已判為遺失)時, 以首則告知; 前端所給之值只作比較, 不留存、不輸出
        if (typeof mark === 'string') {
            let markNow = getMark(q)
            if (missed || mark !== markNow) {
                pms.unshift({ mode: 'mark', data: { mark: markNow, missed } })
            }
        }

        //trigger
        ea.trigger(clientId, { clientId })

        //resolve
        pm.resolve(pms)

    }

    //failPoll, 輪詢處理失敗之單一出口; token為該次輪詢所帶且已記住者(尚未取得者為undefined)
    let failPoll = (err, pm, token) => {
        eeEmit.withToken(token, 'error', { msg: '[sys:polling] error', err })
        pm.reject('[sys:polling] error')
    }

    //onExecute, 具名以供clearBroadcast移除
    //判斷順序(先到者先回): 函數名、已停止、clientId、token長度、名額、記住token、讀取記號、驗證、已停止、驗證結果、是否已重新進入、名額、建立狀態並回覆; 複製輸入與每次讀取其一欄之後另判是否已停止
    let onExecute = function(func, input, pm) {

        //check, 只處理[sys:polling], 其他函數名由應用端之監聽回應
        if (func !== '[sys:polling]') {
            return
        }

        //check, 已停止者只拒絕: 停止可能發生於同一次execute派發中先註冊之監聽內, 此時本監聽雖已移除仍會被呼叫(eventemitter3走派發開始時之監聽清單); 不回應則前端等到自身逾時
        if (cleared) {
            pm.reject(msgStopped)
            return
        }

        //tk, 本次輪詢之token, 於長度與名額檢查通過後取得; 其後之失敗通知皆帶之, 使診斷輸出遮罩
        let tk

        // console.log(`execute: [sys:polling]`, input)
        try {

            //inp, 已提供verifyPolling時取輸入之複本(深複製, 保留循環參照), clientId、token、記號與交給鉤子者皆為同一份, 不再讀原輸入物件
            //why: 檢查之值須即使用之值; 驗證期間同一input物件(同一事件物件上各execute監聽共用)可能被其他監聽器改動, 或其屬性為getter而每次讀取不同
            //未提供者只讀clientId、token與記號各一次, 不複製
            let inp = verifyPolling === null ? input : cloneData(input)

            //readInp, 讀取輸入之一欄; 輸入為同一行程內直接給之物件時, 複製與讀取會執行其getter, 其中可能停止本伺服端, 已停止者拋錯而由下方catch拒絕, 不再檢查其值、不建立任何狀態
            let readInp = (key) => {
                let v = get(inp, key)
                if (cleared) {
                    throw new Error(msgStopped)
                }
                return v
            }

            //clientId, 不合者只拒絕, 不發事件(事件數不得由遠端決定)、不寫入佇列、不交給在線偵測
            let clientId = readInp('clientId')
            // console.log('clientId', clientId)
            if (!checkClientId(clientId)) {
                pm.reject(msgClientId)
                return
            }

            //token, 字串過長者只拒絕, 不發事件、不記入遮罩清單、不呼叫鉤子; 非字串者交鉤子判斷
            let token = readInp(pollingTokenKey)
            if (typeof token === 'string' && token.length > TOKEN_LEN_MAX) {
                pm.reject(msgToken)
                return
            }

            //check, 滿額時不必呼叫鉤子
            if (isFull(clientId)) {
                rejectFull(pm)
                return
            }

            //remember, 記住輪詢輸入之token, 其後診斷輸出之細節中該字串遮罩為***
            remember(token)
            tk = token

            //mark, 前端所知之記號, 不檢查其值(非字串者視同未帶); 於交出inp之前讀取
            let mark = readInp('mark')

            //未提供verifyPolling, 同步處理
            if (verifyPolling === null) {
                poll(clientId, mark, pm)
                return
            }

            //已提供verifyPolling, 驗證放行之後才有任何副作用(建立佇列、在線身分、取出訊息); inp交出後不再使用, 故鉤子對它之改動不影響本套件
            //q0, 呼叫鉤子當下該clientId之佇列(未在線為undefined), 供放行後判斷驗證期間是否已離線並重新進入
            let q0 = broadcastMessages.get(clientId)
            verify(inp)
                .then((r) => {

                    //check, 驗證期間已停止者只拒絕: 不建立任何狀態、不發任何事件
                    if (cleared) {
                        pm.reject(msgStopped)
                        return
                    }

                    //拒絕: 固定訊息回前端(不洩漏原因), 原因只經error事件供稽核; 不建立任何狀態
                    if (!r.pass) {
                        eeEmit.withToken(tk, 'error', { msg: r.msg, err: r.err }) //err可能含該token, 而驗證期間其他輪詢之token可能已使其自遮罩清單淘汰, 故隨事件帶出
                        pm.reject(msgDenied)
                        return
                    }

                    //check, 呼叫鉤子時在線而驗證期間已離線並重新進入者拒絕: 該clientId可能已改由他人使用, 放行即取得其廣播; 離線而未重新進入者照常放行(不以離線為由拒絕, 否則前端恢復連線時被誤拒)
                    let q1 = broadcastMessages.get(clientId)
                    if (q0 !== undefined && q1 !== undefined && q1 !== q0) {
                        eeEmit('error', { msg: msgDenied, err: 'clientId re-entered during verification' })
                        pm.reject(msgDenied)
                        return
                    }

                    //check, 驗證期間可能已滿額
                    if (isFull(clientId)) {
                        rejectFull(pm)
                        return
                    }

                    poll(clientId, mark, pm)

                })
                .catch((err) => {
                    //放行後之處理或回覆失敗: 未停止者以輪詢處理失敗通知並拒絕該次輪詢(使請求不懸置); 回覆本身再拋錯者只通知, 以免成為未處理的rejection而使行程崩潰
                    if (cleared) {
                        return
                    }
                    try {
                        failPoll(err, pm, tk)
                    }
                    catch (err2) {
                        eeEmit.withToken(tk, 'error', { msg: '[sys:polling] error', err: err2 })
                    }
                })

        }
        catch (err) {
            // console.log('[sys:polling] error', err)

            //check, 複製或讀取輸入期間已停止者, 不論是否由輸入自身拋錯, 皆以固定訊息拒絕
            if (cleared) {
                pm.reject(msgStopped)
                return
            }

            failPoll(err, pm, tk)
        }
    }

    //broadcast, 以呼叫當下之值(複製一次)推入各在線客戶端之佇列; 本檔之複製皆用cloneData: 位元組值整塊複製且不與原值共用記憶體(不因打包方式而異), 函數、Error等無法複製者為原物件
    //佇列則數不另設上限: 訊息本體各佇列共用同一份, 佇列只含一個在線期限內之廣播, 其則數由部署方呼叫broadcast之次數決定
    let broadcast = (data) => {

        //check, 已停止者無作用
        if (cleared) {
            return
        }

        //msg, 先複製再推入: 無法複製而拋錯者不進入任何佇列
        let msg = {
            mode: 'broadcast',
            data: copyData(data),
        }
        broadcastMessages.forEach((q) => {
            q.msgs.push(msg)
        })

    }

    //getMessages, 回傳一般物件(以fromEntries建立, 任意clientId皆為自有屬性), 只含尚未取走之訊息; 複製後交出, 避免外部修改內部數據
    let getMessages = () => {
        return Object.fromEntries(Array.from(broadcastMessages, ([k, q]) => [k, copyData(q.msgs)]))
    }

    //clearBroadcast, 停止並釋放, 可重複呼叫
    //why: 原只清廣播計時器, 在線偵測之計時器要到全部客戶端逾時(預設10秒)才自行清除, 期間撐住行程且停止後仍派發clientLeave; 停止後才到之輪詢亦會再啟動在線偵測
    let t = null
    let clearBroadcast = () => {

        //check, 已停止則不再處理
        if (cleared) {
            return
        }
        cleared = true

        //停止修剪廣播訊息之計時器
        if (t !== null) {
            clearInterval(t)
            t = null
        }

        //移除execute監聽, 停止後不再處理輪詢, 亦不再啟動在線偵測
        instWConverServer.off('execute', onExecute)

        //結束在途之驗證: 各輪詢隨即以msgStopped拒絕, 時限計時器一併清除(不等鉤子; 否則行程會被多撐住至多一個時限)
        for (let pmStop of verifying) {
            pmStop.resolve()
        }

        //清空廣播訊息, 其後broadcast無作用; 須先於補發clientLeave(離線時先清佇列再發事件, 與在線逾時之leave一致)
        broadcastMessages = new Map()

        //釋放在線偵測; 補發以已送達clientEnter而尚未送達clientLeave者為準
        ea.clear()
        let n = delivered.size
        let nFinal = n
        for (let key of Array.from(delivered)) {
            n--
            eeEmit.final('clientLeave', key, { clientId: key })
            eeEmit.final('clientChange', n)
        }
        delivered.clear()

        //stop, 補發已排定後通知(此後除進行中之派發與補發事件外不再通知)
        if (trace) {
            trace('stop', { final: nFinal })
        }

    }

    //同一事件物件上前一實體停止時補發而尚未送達之事件, 於掛載之前先行送出: 使用端於重建後才掛上之監聽不會收到前一實體之進出; 各選項皆已檢測完, 選項給錯而建構拋錯者不送出
    flushFinals(instWConverServer)

    //save, 先指派屬性再註冊監聽、建立計時器: 指派失敗(例如不可擴充之物件)時不殘留監聽與計時器
    instWConverServer.getClients = ea.get
    instWConverServer.hasClient = hasClient
    instWConverServer.getMessages = getMessages
    instWConverServer.broadcast = broadcast
    instWConverServer.clearBroadcast = clearBroadcast

    //execute, 先註冊監聽再建立計時器: 註冊失敗時不殘留計時器
    instWConverServer.on('execute', onExecute)

    //修剪已離線客戶端之佇列: 離線時已於在線偵測之leave內先刪(見上), 此為保底(計時器數量與停止語意維持不變)
    t = setInterval(() => {
        let keys = new Set(map(ea.get(), 'key'))
        let nRemoved = 0
        for (let k of Array.from(broadcastMessages.keys())) {
            if (!keys.has(k)) {
                broadcastMessages.delete(k)
                nRemoved++
            }
        }
        if (trace) {
            trace('prune', { queues: broadcastMessages.size, removed: nRemoved })
        }

        //彙總通知滿額而被拒者; prune之觀察回調內停止者由eeEmit之停止閘門略過
        noticeFull()
    }, 1000)

    //未提供verifyPolling(含拼錯鍵名)者照舊放行, 於啟動完成後明顯提示恰一次; 不受opt.debug與opt.logDetail影響
    //摘要之鍵名同getOptReader交給funLog之{ fn, reason, key }, 使用端可用同一個鍵篩選
    if (verifyPolling === null) {
        diag('[w-serv-broadcast] no verification is set, anyone who can connect can use this service; set opt.verifyPolling to require it', { fn: 'w-serv-broadcast', reason: 'noVerifyPolling' }, undefined, 'warn')
    }

    return instWConverServer
}


export default WServBroadcastServer
