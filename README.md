# 維基百科對戰

網址：https://wikibattle.pages.dev

從起點條目出發，只能點文章內文的連結，目標是抵達終點條目。分成兩種玩法：

- **單人練習**：自己出題或隨機出題。
- **即時對戰**：2 至 8 人在同一個房間比賽。

## 架構

| 部分 | 位置 | 說明 |
| --- | --- | --- |
| 網頁 | `public/index.html` | 單一檔案。條目內容直接從瀏覽器呼叫 zh.wikipedia.org API 取得（CORS `origin=*`，`variant=zh-tw` 轉成繁體）。 |
| 轉接層 | `functions/api/room/[code].js` | Pages Function。把 `/api/room/<代碼>` 的 WebSocket 轉給房間伺服器。 |
| 房間伺服器 | `rooms/src/room.js` | Worker `wikibattle-rooms`，裡面是 Durable Object `Room`，一個房間一個實例，使用 SQLite storage。`workers_dev` 關閉，不對外開網址。 |

## 對戰規則（程式裡的實作）

- **人數**：一個房間最多 8 人（`MAX`）。房間滿了的時候，如果還在大廳，會把一位離線的玩家移出，讓新玩家進來。
- **出題**：每局由一人選起點（role `s`）、另一人選終點（role `t`）。第一次湊滿 2 人時抽籤，也就是把玩家順序打亂（`order`）；房間人數掉到 1 人、之後又湊滿 2 人時，會重新抽一次。抽籤時伺服器記下時間 `drawAt`，抽完 5 秒內在房間裡的玩家都會看到「抽選出題者」動畫：兩個轉輪捲動玩家名字，分別停在指定起點與指定終點的人。之後每按一次「再來一局」，出題的人就沿著順序往後輪一位（`k`），這不是抽籤，所以沒有動畫。結算畫面會預告下一局由誰出題（`next`）。
- **開始**：所有人都按準備後，倒數 3.5 秒開始，時間以伺服器為準。比賽中才加入的人先觀戰，狀態是 `idle`（下一局參賽），可以看到每個人的進度。
- **勝負模式**，在房間裡選：
  - **步數少者勝**（`steps`）：同步賽。只要還有人沒走完同一步，網頁就會鎖住點擊，等所有人跟上。伺服器會把「已不可能少於目前最佳步數」的玩家判為 `out`。步數一樣時，比抵達所花的時間。
  - **搶先抵達**（`race`）：各走各的，第一個抵達的人獲勝。其他人都放棄的話，留下的最後一人獲勝。
- 比賽中可以看到每位對手的步數、目前所在的條目和走過的路線，也可以打開對手正在看的頁面（唯讀，多人時用上方的按鈕切換要看誰）。
- 有人離線時：在大廳可以移除該玩家，在比賽中可以判定該玩家棄權（訊息 `drop`，狀態變成 `left`）。
- 玩家身分：瀏覽器分頁各自有一組 `pid`，存在 sessionStorage，伺服器不會把別人的 `pid` 傳出去。其他玩家只用公開的 `uid` 辨識。
- 消歧義頁（`pageprops.disambiguation`）不得作為起點或終點。指定時會被拒絕，並列出幾個確切條目當作建議；隨機抽選和輸入建議清單也會排除消歧義頁。
- 介面文字一律採正式書面語，稱呼玩家為「您」。

## 畫面細節

- 開站動畫：每次打開網站都會先出現藍底畫面，拼圖球落下、標題浮現，下方路線列從起點跑到終點，約 1.7 秒後整個畫面往上滑開（`#splash`）。萬一網頁卡住，6 秒後也會自動消失。
- 封面：首頁標題旁是維基百科拼圖球（`public/globe.webp`，取自 Commons 的 `Wikipedia-logo-v2.svg`，縮成 368px 寬）。分享連結時的預覽圖是 `public/cover.jpg`（1200×630）。頁尾註明本站為非官方遊戲，與維基媒體基金會無關。分頁圖示仍是方格旗。
- 「隨機」抽選：按鈕上的骰子翻滾、點數亂跳；輸入框上會蓋一層拉霸轉輪（`.reel`），先閃動顯示「抽選中…」，取得條目後快速捲過一批隨機條目名稱、逐漸變慢，最後停在抽中的條目（練習模式起點先停、終點後停）。房間裡其他玩家看到出題者的新題目時，輸入框會閃一下。
- 點選連結：被點的連結先亮起，目前的條目往左滑並變淡，畫面中央出現「正在前往「…」」（按上一頁時是「正在返回」），新條目從右邊滑入（上一頁從左邊滑入），路線列上的新站會跳一下。換頁至少 0.42 秒，讓動畫看得到；載入期間計時暫停，不影響成績。
- 近期戰績：對戰紀錄會寫出獲勝者，例如「甲 獲勝」、「您獲勝」、「平手」，小字列出自己的步數與是否抵達。
- 系統設定為「減少動態效果」時，滑動改成淡入淡出、骰子不翻滾，但轉輪的名稱仍會跳動。
- 舊分頁自動更新：`deploy.sh` 每次部署都會把版本號寫進 `index.html` 的 `BUILD` 和 `public/version.txt`。網頁開啟時（以及切回分頁時）會比對兩者，伺服器較新而且不在比賽中，就重新整理一次。

## 部署

這台電腦的 wrangler 已經登入，使用 cs2-pickem 專案裡裝好的 wrangler。

```sh
# 房間伺服器（改了 rooms/ 才需要）
cd rooms && /c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler deploy

# 網站，含 functions/。一定要用 deploy.sh，它會順便蓋上版本號（見上面「舊分頁自動更新」）
cd /c/Claude_Code/wikirace && ./deploy.sh dev    # 預覽：dev.wikibattle.pages.dev
cd /c/Claude_Code/wikirace && ./deploy.sh main   # 正式網址
```

先用 `./deploy.sh dev` 測試，測完再 `./deploy.sh main`。部署到正式網址後，腳本會自動刪掉其他所有部署（舊版本和預覽），所以只會剩下 https://wikibattle.pages.dev 和這次部署的專屬網址。代價是無法在 Cloudflare 後台回復到舊版本，要回復就改程式重新部署。

如果需要手動清理：

```sh
/c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler pages deployment list --project-name wikibattle --environment preview
/c/Claude_Code/cs2-pickem/node_modules/.bin/wrangler pages deployment delete <Id> --project-name wikibattle --force
```

房間伺服器和網頁之間的訊息格式改了的話，要兩邊一起部署：先部署房間伺服器，緊接著部署網站。
