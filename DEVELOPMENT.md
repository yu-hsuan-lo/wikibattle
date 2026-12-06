# 開發文件

[維基百科對戰](README.md)的開發、部署和維護說明。網站介紹見 [README](README.md)。

網址：https://wikibattle.yu-hsuan-lo.workers.dev

## 技術概要

- **前端**：單一 HTML 加上原生 JavaScript，不用框架，也不需要建置步驟。條目內容由瀏覽器直接向 zh.wikipedia.org API 取得。
- **後端**：整個網站是一個 Cloudflare Worker `wikibattle`，用 workers.dev 的網址。網頁由 Worker 的靜態檔案（Static Assets）直接提供；`/api/room/<代碼>` 的 WebSocket 交給同一個 Worker 裡的 Durable Object，每個房間一個實例，使用 WebSocket Hibernation 與 SQLite storage。
- **安全性**：嚴格的 Content Security Policy（不允許 inline script）、訊息與聊天頻率限制、伺服器端路線驗證、玩家身分代碼不外流。

## 專案結構

```
public/          網頁：index.html、app.js、theme.js（淺色／深色）、_headers（安全標頭）、預覽圖
src/worker.js    Worker 入口：/api/room/<代碼> 交給房間，其餘都是 public/ 的靜態檔案
src/room.js      房間（Durable Object）
wrangler.jsonc   Worker 設定：網址、靜態檔案、Durable Object，以及測試用的 env dev
deploy.sh        部署腳本：蓋版本號後部署（dev 為測試版，main 為正式版）
docs/images/     README 的截圖（淺色、深色各一張，README 用 <picture> 依 GitHub 主題顯示）
DEVELOPMENT.md   本文件
```

## 架構

| 部分 | 位置 | 說明 |
| --- | --- | --- |
| 網頁 | `public/index.html`、`public/app.js`、`public/theme.js` | HTML 與 CSS 在 index.html，程式全部在 app.js（整段包在一個區塊裡，不建立全域變數）；只有切換淺色／深色的 theme.js 放在 `<head>` 先載入。條目內容直接從瀏覽器呼叫 zh.wikipedia.org API 取得（CORS `origin=*`，`variant=zh-tw` 轉成繁體）。 |
| 安全標頭 | `public/_headers` | CSP（只允許本站的 app.js 執行，不允許 inline script；條目內容只能從維基百科／維基媒體載入）、禁止被其他網站以 iframe 嵌入等。新增外部資源時要記得一併放行。 |
| Worker 入口 | `src/worker.js` | 只有 `/api/*` 會先經過這裡（`run_worker_first`），其餘請求直接由靜態檔案回應。`/api/room/<代碼>` 檢查代碼格式、必須是 WebSocket，而且 `Origin` 要和網站同源（其他網站的網頁不能代替訪客加入房間），再交給該房間的 Durable Object。 |
| 房間 | `src/room.js` | Durable Object `Room`，一個房間一個實例，使用 SQLite storage。 |
| 網址 | `wrangler.jsonc` | `workers_dev` 開啟，網址是 `wikibattle.yu-hsuan-lo.workers.dev`（Worker 名稱加上帳號的 workers.dev 子網域 `yu-hsuan-lo`，同帳號的 CS2 Pick'Em 在 `cs2.yu-hsuan-lo.workers.dev`）。`preview_urls` 關閉，舊版本沒有自己的網址。 |
| 測試版 | `wrangler.jsonc` 的 `env.dev` | Worker `wikibattle-dev`，網址是 `wikibattle-dev.yu-hsuan-lo.workers.dev`。房間是另一組 Durable Object，測試不會影響正式房間。測完用 `./deploy.sh dev-remove` 刪掉。 |

## 對戰規則（程式裡的實作）

- **人數**：一個房間最多 8 人（`MAX`）。房間滿了的時候，如果還在大廳，會把一位離線的玩家移出，讓新玩家進來。
- **房間代碼**：新建的房間是 6 碼（排除易混淆的 I、L、O、0、1），不易被猜中。加入時接受 4 到 8 碼，舊的 4 碼房間仍可使用。大廳的代碼旁有複製按鈕（只複製代碼），「複製邀請連結」則複製含代碼與網址的邀請文字。
- **房主**：建立房間的人是房主（名稱旁有「房主」標籤）。只有房主能變更勝負模式與規則（`opts`），以及移出玩家：大廳中移除離線玩家（`drop`），或在任何時候移出玩家（`kick`，按兩下確認）。被移出的分頁會記在 `banned`，不能再加入同一房間。房主離線超過 30 秒（`HOST_GRACE`）才交給最早加入且在線的玩家，避免網路短暫中斷就換人；交接由 alarm 觸發。比賽中有人離線卡住同步時，任何人都可以判定該玩家棄權（`drop`）。
- **出題**：每局由一人選起點（role `s`）、另一人選終點（role `t`）。第一次湊滿 2 人時抽籤，也就是把玩家順序打亂（`order`）；房間人數掉到 1 人、之後又湊滿 2 人時，會重新抽一次。抽籤時伺服器記下時間 `drawAt`，抽完 5 秒內在房間裡的玩家都會看到「抽選出題者」動畫：兩個轉輪捲動玩家名字，分別停在指定起點與指定終點的人。之後每按一次「再來一局」，出題的人就沿著順序往後輪一位（`k`），這不是抽籤，所以沒有動畫。結算畫面會預告下一局由誰出題（`next`）。伺服器會向維基百科查證出題者指定的條目（`checkPage`）：標題與繁體顯示名稱以維基百科為準，消歧義頁與非條目頁面會被拒絕（回 `note: badpage`）。
- **開始**：所有人都按準備後，倒數 3.5 秒開始，時間以伺服器為準。比賽中才加入的人先觀戰，狀態是 `idle`（下一局參賽），可以看到每個人的進度。
- **勝負模式**，在房間裡選：
  - **步數少者勝**（`steps`）：同步賽。只要還有人沒走完同一步，網頁就會鎖住點擊，等所有人跟上。步數一樣時，比用時。伺服器會把步數已不可能少於目前最佳成績、或步數相同但用時已不可能更短的玩家判為 `out`。
  - **搶先抵達**（`race`）：各走各的，用時最短的人獲勝。其他人都放棄的話，留下的最後一人獲勝。
- **用時**：不計載入條目的時間，步數少者勝也不計等其他人跟上的時間，網路快慢不影響勝負。官方用時由伺服器計算（每位玩家的 `ld`、`wt`）：
  - 載入：網頁點選連結時送 `{t:'ld'}`，載入完成後照常送出該步（`mv`／`done`），伺服器把兩者之間的時間扣掉，每一步最多扣 5 秒（`LOAD_MAX`），以免改過的網頁把思考時間也算成載入。每一步只能扣一次（`ldStep`），同步等待中送的 `ld` 不受理。起點條目從開賽時起算，到網頁顯示起點後送 `{t:'in'}` 為止。
  - 同步等待：伺服器依各玩家的步數自行記錄（`relock()`），不採信網頁。
  - 因為較晚抵達的人扣掉載入時間後仍可能比較快，有人抵達後不會立刻結算：`floor()` 算出每位進行中玩家用時的下限（載入中的那一步先假設會扣滿 5 秒），等所有人都確定無法更快才判為 `out` 並結算。需要等候時，`wake()` 記下時間（`due`），由 alarm 喚醒重新判定，所以搶先抵達模式最多會在第一人抵達後多等約 5 秒。
  - 網頁上的計時也在載入和同步等待時暫停（`hold()`），與伺服器的算法相同；重新整理後由伺服器傳回已扣除的總數（`pz`）。結算畫面顯示的是伺服器的用時。
- **防作弊**：步數與路線由伺服器自己記錄（每位玩家的 `moves`，第 0 筆是起點），不採信客戶端回報的步數。
  - 網頁每走一步就送出 `{t:'mv', at, add}`：`at` 是 `add[0]` 的序號，每筆是 `{id, title, disp, via, back}`，`via` 是實際點選的連結標題。伺服器略過已收過的步驟；序號跳號時整則忽略，等網頁收到最新狀態後補送（每秒最多一次）。抵達終點送 `done`，放棄送 `quit`，格式相同。
  - 伺服器立刻檢查：上一頁必須回到前一個條目、規則禁用上一頁時不得使用，而且第 n 步不得早於開賽後 n × 350 毫秒（`STEP_MIN`；網頁每換一頁至少 420 毫秒）。不符合就判定 `dq`（路線未通過驗證）。
  - 每個「前進」步驟都會在背景向維基百科核對（`checkLink`）：先查 from 條目的連結表中有沒有 `via`，而且 `via`（可能是重新導向）通往下一個條目；查不到時，再比對玩家實際看到的 zh-tw 頁面的連結。確定不存在就判 `dq`。
  - 抵達終點時先進入 `chk`（驗證中），等該玩家的所有步驟都核對完才變成 `done`。搶先抵達模式中，較早抵達但還在驗證的玩家會先等驗證結果，不會被較晚抵達的人搶走勝利。
  - 維基百科連不上或逾時（6 秒）時一律放行，寧可放過也不誤判。以從各種條目出發的隨機點擊測試過 200 個合法連結，沒有誤判。
- **聊天**：房間內有浮動的「聊天」按鈕，大廳、比賽中、結算畫面都能用，收合時顯示未讀數。訊息另外廣播（`{t:'chat', m}`），連線時送出最近 40 則紀錄（`{t:'chat', list}`），不放進每次的 `state`。每則最多 200 字；中文輸入法選字時按 Enter 不會送出。
- **防濫用**：每個連線每秒最多 8 則訊息（最多累積 30 則），超過就斷線（代碼 4008）；聊天另外限制約每 1.4 秒一則（最多連發 5 則），超過時回 `note: slow`。名稱與條目名稱會去除控制字元、零寬字元與雙向文字控制字元；同一房間名稱重複時自動加上編號（例如「甲2」）。
- 比賽中可以看到每位對手的步數、目前所在的條目和走過的路線，也可以打開對手正在看的頁面（唯讀，多人時用上方的按鈕切換要看誰）。重新整理或斷線重連時，伺服器會把自己記錄的路線（含上一頁的堆疊）傳回給該玩家，接著繼續比賽。
- 玩家身分：瀏覽器分頁各自有一組 `pid`，存在 sessionStorage，伺服器不會把別人的 `pid` 傳出去。其他玩家只用公開的 `uid` 辨識。
- 消歧義頁（`pageprops.disambiguation`）不得作為起點或終點。指定時會被拒絕，並列出幾個確切條目當作建議；隨機抽選和輸入建議清單也會排除消歧義頁。
- 介面文字一律採正式書面語，稱呼玩家為「您」。

## 畫面細節

- 開站動畫：每次打開網站都會先出現藍底畫面，拼圖球落下、標題浮現，下方路線列從起點跑到終點，約 1.7 秒後整個畫面往上滑開（`#splash`）。萬一網頁卡住，6 秒後也會自動消失。
- 封面：首頁標題旁是維基百科拼圖球（`public/globe.webp`，取自 Commons 的 `Wikipedia-logo-v2.svg`，縮成 368px 寬）。分享連結時的預覽圖是 `public/cover.jpg`（1200×630，改圖後把 index.html 裡 og:image 的 `?v=` 加一，讓各平台重新抓圖）。頁尾標註資料來源：中文維基百科。分頁圖示是 `public/favicon.svg`：藍底上一段小路線，起點圓圈連到終點方格磚；`public/apple-touch-icon.png`（180×180）是同一個圖示去掉圓角的版本，給手機加到主畫面用。
- 「隨機」抽選：按鈕上的骰子翻滾、點數亂跳；輸入框上會蓋一層拉霸轉輪（`.reel`），先閃動顯示「抽選中…」，取得條目後快速捲過一批隨機條目名稱、逐漸變慢，最後停在抽中的條目（練習模式起點先停、終點後停）。房間裡其他玩家看到出題者的新題目時，輸入框會閃一下。
- 點選連結：被點的連結先亮起，目前的條目往左滑並變淡，畫面中央出現「正在前往「…」」（按上一頁時是「正在返回」），新條目從右邊滑入（上一頁從左邊滑入），路線列上的新站會跳一下。換頁至少 0.42 秒，讓動畫看得到；載入期間計時暫停，不影響成績（對戰時的算法見上面的「用時」）。
- 近期戰績：對戰紀錄會寫出獲勝者，例如「甲 獲勝」、「您獲勝」、「平手」，小字列出自己的步數與是否抵達。紀錄存在瀏覽器（localStorage `hist`，最多 30 筆，首頁顯示 8 筆）；右上角「清除紀錄」要在 3 秒內按兩下才會清除，和移出玩家的確認方式相同。
- 淺色／深色：預設跟隨系統設定，首頁右上角的按鈕（月亮／太陽圖示）可以切換，選擇存在 localStorage（`wr-theme`），之後一直使用該設定。`public/theme.js` 在 `<head>` 載入，第一次繪製前就設好 `<html data-theme>`，不會先閃一下錯的顏色；CSS 的顏色都用 `light-dark()` 寫，`:root[data-theme]` 只負責指定 `color-scheme`。切換時整頁淡入淡出（View Transitions），手機瀏覽器的網址列顏色（`theme-color`）也跟著換。
- 條目內容的深色模式：條目頁面與觀戰面板也跟著切換，做法分三層。
  1. 條目區的顏色都用 `light-dark()` 寫，並定義維基百科自己的顏色變數（`--color-base`、`--background-color-neutral-subtle` 等），讓條目 HTML 裡引用這些變數的 inline style 和模板樣式也能變色。
  2. 深色時 `<html>` 會加上 `skin-theme-clientpref-night`，模板樣式（TemplateStyles）裡維基百科自帶的深色規則因此生效；標了 `skin-invert` 的元素（數學式圖片、部分圖表）用 `filter` 反相；標了 `notheme` 的保留原本的淺色。
  3. 寫死的顏色由 `app.js` 的 `shade()`（讀 inline style 與 `bgcolor`）和 `shadeLive()`（插入頁面後讀計算後的樣式，抓模板 class 設定的顏色）在載入條目時標記一次：有文字的淺色或中間色背景標 `dkb`，深色模式時換成同色相的深色（`--dbg`）；在深色底上太暗的文字標 `dkf`，換成較亮的顏色（`--dfg`）；沒有文字的色塊（圖例）保留原色。標記只在 `:root[data-theme=dark]` 的 CSS 裡生效，所以切換主題不必重新載入條目。`shadeLive()` 每頁約 10–30 毫秒。
  - 圖說框與資訊框裡的圖片在深色模式下墊白底，透明背景的圖才看得清楚。
- 系統設定為「減少動態效果」時，滑動改成淡入淡出、骰子不翻滾，但轉輪的名稱仍會跳動。
- 舊分頁自動更新：`deploy.sh` 每次部署都會在 `.build/` 裡把版本號寫進 `app.js` 的 `BUILD` 和 `version.txt`（原始碼裡的 `BUILD` 不會被改動）。網頁開啟時（以及切回分頁時）會比對兩者，伺服器較新而且不在比賽中，就重新整理一次。

## 部署

需要已登入 Cloudflare 的 wrangler（`npx wrangler login`）。`deploy.sh` 預設使用作者電腦上 cs2-pickem 專案裡裝好的 wrangler（`/c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler`），找不到時改用 `npx wrangler`，也可以用環境變數 `WRANGLER` 指定。專案用 git 管理版本。

```sh
# 本機測試：http://localhost:8787，房間也在本機執行
npx wrangler dev --env=""

# 1. 測試版：部署到 wikibattle-dev.yu-hsuan-lo.workers.dev，測完刪掉
./deploy.sh dev
./deploy.sh dev-remove

# 2. 正式版：先 git commit 再部署
git add -A && git commit -m "..."
./deploy.sh main
```

- 一定要用 `deploy.sh` 部署：它把 `public/` 複製到 `.build/`、蓋上版本號再上傳（見上面「舊分頁自動更新」）。
- `./deploy.sh main` 只在 git 沒有未提交的變更時才會執行。每個版本都標上 commit（`--tag`），`$W versions list` 可以看到哪個 commit 上線過。
- 網頁和房間在同一個 Worker，一次部署就會一起更新。部署時房間的連線會中斷，網頁會自動重新連上，接回原本的比賽（房間資料存在 SQLite storage，尚未完成的路線驗證也會接續）。如果改了網頁和房間之間的訊息格式，進行中的舊版分頁那一局可能無法正常結算；比賽結束後會自動更新成新版。

## 自行部署

需要 Cloudflare 帳號，以及已登入的 [wrangler](https://developers.cloudflare.com/workers/wrangler/)（`npx wrangler login`）。

網址會是 `wikibattle.<你的 workers.dev 子網域>.workers.dev`。請把以下位置的 `wikibattle.yu-hsuan-lo.workers.dev` 換成自己的網址，再執行 `./deploy.sh main`：

- `public/_headers` 的 `connect-src`（正式版與測試版）
- `public/index.html` 的 `og:*` 網址
- `public/app.js` 在本機檔案開啟時的提示文字
- `src/room.js` 向維基百科送出的 User-Agent

## 出問題時回復

- `$W rollback` 會回到上一個版本，立即生效，網頁和房間一起回復（`$W versions list` 可看版本清單，tag 欄是 commit）。也可以在 Cloudflare 後台 → Workers & Pages → wikibattle → Deployments 操作。
- 要回到更早的版本，用 `git log` 找到那個 commit，`git checkout <commit>` 後執行 `./deploy.sh main`（記得之後 `git checkout main` 回來）。
- 回復後，已開著網頁的分頁會因為 `version.txt` 不同而重新整理一次。

用 `$W tail wikibattle` 可以即時看到 Worker 和房間的紀錄，例如被判定 `dq` 的路線（`dq <房間> <名稱> <from> <via> <to>`）和維基百科連不上的情況（`link check unavailable`）。
