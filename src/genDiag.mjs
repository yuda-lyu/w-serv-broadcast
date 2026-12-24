import isbol from 'wsemi/src/isbol.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getDiagSecrets from 'wsemi/src/getDiagSecrets.mjs'


//本套件之診斷輸出一律由wsemi之getDiag提供(規則見wsemi sgud/rule/rulebook_diag.md R-DIAG-01, 跨套件規格為主控dspec〈診斷輸出與遮罩〉D1~D4), 本檔只有本套件之宣告, src內除本檔外不得直接呼叫console
//  預設只輸出固定標籤與安全摘要(不含error事件內容之值: 其可能含token或使用者識別), opt.logDetail為true時輸出遮罩後之細節, opt.funLog(label, safe, detail)給予時診斷輸出只交給它


//SAFE_KEYS, 本套件之safe會用到之鍵(白名單外之鍵由getDiag丟棄; errType、errCode恆含): src為通報來源('listener'監聽器拋錯、'error'本套件自發之error), name為監聽器拋錯之事件名;
//  fn與reason為啟動提示之套件名與原因(鍵名同wsemi之getOptReader交給funLog之{ fn, reason, key }, 使用端可用同一個鍵篩選)
const SAFE_KEYS = ['src', 'name', 'fn', 'reason']

//TOKEN_MAX, 記住之token數量上限(依序淘汰最舊者): 伺服端每個前端皆可帶不同token, 須有界
const TOKEN_MAX = 64


//checkOptLog, 讀取診斷輸出設定, 供WServBroadcastServer與WServBroadcastClient建構時使用; rd為該端之選項讀取器(wsemi之getOptReader), 不拋錯
//  給了而型別不對、或讀取拋錯者視為未給而取預設(與w-serv-webdata、w-serv-hapi相同), opt.debug恰為true時由rd各提示一次
//  logDetail: 布林(僅原生布林值), 預設false; true時console輸出還原為含錯誤原文之細節(供除錯), 憑證與token仍遮罩
//  funLog: 函數(label, safe, detail), 預設無; 給予時診斷輸出只交給它(不寫console), detail為完整細節(憑證與token已遮罩)
//  回傳固定快照{ logDetail, funLog }, 其後各路徑共用此快照, 不再讀取使用端的opt(getter可能前後不同)
function checkOptLog(rd) {
    return {
        logDetail: rd('logDetail', false, isbol, 'a boolean', 'false'),
        funLog: rd('funLog', null, isfun, 'a function', 'none'),
    }
}


//genDiag, 回傳{ diag, remember }
//  diag: wsemi之診斷輸出實例diag(label, safe, getDetail, level), 另帶diag.brief、diag.mask、diag.err、diag.copy、diag.with(見wsemi getDiag)
//  remember(token): 記住一個token(伺服端為輪詢輸入之__sysToken__, 前端為getToken所得), 其後診斷輸出之細節中該字串遮罩為***; 非空字串才記, 超過TOKEN_MAX者淘汰最舊者
function genDiag(optLog) {

    //book, 以插入順序為新舊
    let book = new Set()
    let remember = (token) => {
        if (typeof token !== 'string' || token === '') {
            return
        }
        book.delete(token)
        book.add(token)
        if (book.size > TOKEN_MAX) {
            book.delete(book.values().next().value)
        }
    }

    //secrets為函數形式: 每次輸出時取當下之清單
    let diag = getDiag(optLog, {
        secrets: () => {
            return getDiagSecrets({ values: Array.from(book) })
        },
        safeKeys: SAFE_KEYS,
    })

    return { diag, remember }
}


export { checkOptLog, genDiag }
