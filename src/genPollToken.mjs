import isThenable from 'wsemi/src/isThenable.mjs'


/**
 * 產生供輪詢取得token之函數, 每輪呼叫getToken一次
 *
 * 是否等候同語言之await: Promise與其他具then函數之物件(下稱Promise)皆等候; then讀取即拋錯者不等候, 由toToken處理
 *
 * getToken每輪回傳同一個尚未完成之Promise者(例如於登入後才完成), 只於第一輪等候它一次, 其後各輪改為接手其結果, 等候再久亦不累積; 換成另一個Promise, 或該Promise已完成者, 照常等候
 *
 * 各輪皆得自己之Promise, 被接手者不再完成: 輪詢不重疊(前一輪未結束時不開始下一輪), 故被接手之輪必已逾時, 其結果無人使用
 *
 * @param {Function} getToken 輸入使用端之取得token函數, 其拋錯原樣向上
 * @param {Function} toToken 輸入將所得之值(Promise者為其結果)轉為送出之token之函數, 不可拋錯
 * @returns {Function} 回傳函數, 所得不是Promise者同步回傳token, 是Promise者回傳以token完成之Promise(原Promise被拒絕者以同一錯誤拒絕)
 */
function genPollToken(getToken, toToken) {

    //waiting, 等候中之Promise(src)與接手其結果之該輪(resolve、reject), 沒有等候中者為null
    let waiting = null

    return () => {
        let src = getToken()

        //check
        if (!isThenable(src)) {
            return toToken(src)
        }

        return new Promise((resolve, reject) => {

            //check, 同一個Promise仍在等候中, 由本輪接手
            if (waiting !== null && waiting.src === src) {
                waiting.resolve = resolve
                waiting.reject = reject
                return
            }

            let w = { src, resolve, reject }
            waiting = w
            let end = () => {
                if (waiting === w) { //已換成另一個Promise者不清除
                    waiting = null
                }
            }
            new Promise((resolve) => {
                resolve(src) //採納src: 其then恰被呼叫一次, 讀取或呼叫時拋錯者成為拒絕
            })
                .then((v) => {
                    end()
                    w.resolve(toToken(v))
                }, (err) => {
                    end()
                    w.reject(err)
                })
        })
    }
}


export default genPollToken
