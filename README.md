# 維基百科對戰

從一個維基百科條目出發，只能點選內文中的連結，比誰先抵達終點條目。支援 2–8 人即時對戰，也可以自己出題練習。

A real-time multiplayer race through Chinese Wikipedia links: start from one article, click only links in the text, and be the first to reach the target.

**立即遊玩：<https://wikibattle.pages.dev>**

![對戰畫面：上方為終點、步數、時間與對手進度，下方為目前所在的條目](docs/images/battle.jpg)

## 玩法

1. 輸入暱稱並建立房間，把邀請連結傳給朋友，每個房間最多 8 人。
2. 系統隨機抽出兩位出題者，一位指定起點、一位指定終點。出題者可以自行輸入條目，或按「隨機」抽選。
3. 所有人按下「準備」後倒數 3 秒開始。只能點選條目內文的藍色連結，抵達終點條目即完成。

勝負方式有兩種，由房主選擇：

- **步數少者勝**：同步進行，每走一步都要等所有人跟上。步數最少者獲勝，步數相同時比用時。
- **搶先抵達**：各自進行，最先抵達終點者獲勝。

每局結束後按「再來一局」，出題者會依序輪替。

不想等人的話，也可以切到「單人練習」自己出題。成績會保存在瀏覽器裡，並可複製成績連結，讓朋友挑戰同一道題目。

## 特色

- **即時觀戰**：比賽中可看到每位對手的步數、所在條目與走過的路線，也可以直接打開對手正在看的頁面。
- **房主管理**：房主可設定勝負方式與規則（禁用上一頁、禁用 Ctrl+F），也可以移出玩家。房主離線超過 30 秒時，由下一位在線玩家接任。
- **房間聊天**：大廳、比賽中與結算畫面都能聊天。
- **防作弊**：每一步都由伺服器向維基百科核對連結是否確實存在，捏造的路線會被判定無效。
- **斷線續玩**：重新整理或斷線後，會自動接回原本的比賽與路線。
- **繁體中文**：條目一律以臺灣正體顯示，消歧義頁不能當作題目。
- 支援深色模式、手機版面，以及系統的「減少動態效果」設定。

| 房間大廳與聊天 | 打開對手正在看的頁面 |
| --- | --- |
| ![房間大廳：玩家名單、起點與終點、房間聊天](docs/images/lobby.jpg) | ![觀戰面板：右側顯示對手目前所在的條目](docs/images/spectate.jpg) |

## 技術架構

- **前端**：單一 HTML 加上原生 JavaScript，不用框架，也不需要建置步驟。條目內容由瀏覽器直接向 zh.wikipedia.org API 取得。
- **後端**：Cloudflare Pages 提供網站與一支 Pages Function，負責把 WebSocket 轉給房間伺服器。房間伺服器是 Cloudflare Worker 上的 Durable Object，每個房間一個實例，使用 WebSocket Hibernation 與 SQLite storage。
- **安全性**：嚴格的 Content Security Policy（不允許 inline script）、訊息與聊天頻率限制、伺服器端路線驗證、玩家身分代碼不外流。

```
public/       網站：index.html、app.js、_headers（安全標頭）、預覽圖
functions/    Pages Function：/api/room/<代碼> 的 WebSocket 轉接
rooms/        房間伺服器（Worker + Durable Object）
deploy.sh     部署腳本：蓋版本號、正式部署打 git tag、保留上一版以便回復
docs/         開發說明與截圖
```

對戰規則在程式裡的實作、通訊協定，以及部署與回復方式，請見 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 自行部署

需要 Cloudflare 帳號，以及已登入的 [wrangler](https://developers.cloudflare.com/workers/wrangler/)（`npx wrangler login`）。

```sh
cd rooms && npx wrangler deploy     # 房間伺服器
cd .. && ./deploy.sh main           # 網站（Cloudflare Pages 專案名稱為 wikibattle）
```

若要部署到其他網址，請一併修改以下位置的 `wikibattle.pages.dev`：

- `functions/api/room/[code].js` 的來源檢查
- `public/_headers` 的 `connect-src`
- `public/index.html` 的 `og:*` 網址
- `rooms/src/room.js` 向維基百科送出的 User-Agent

## 致謝與聲明

- 條目內容來自[中文維基百科](https://zh.wikipedia.org/)，依 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 授權，於遊玩時即時讀取，並未收錄在本專案中。
- 本專案為非官方遊戲，與維基媒體基金會無關。「Wikipedia」名稱及拼圖球標誌（`public/globe.webp`、`public/cover.jpg`）為維基媒體基金會的商標。
