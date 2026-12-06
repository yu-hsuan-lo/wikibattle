# 維基百科對戰

從一個維基百科條目出發，只能點選內文中的連結，比誰先抵達終點條目。支援 2–8 人即時對戰，也可以自己出題練習。

**立即遊玩：<https://wikibattle.yu-hsuan-lo.workers.dev>**

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/battle-dark.jpg"><img src="docs/images/battle-light.jpg" alt="對戰畫面：上方為終點、步數、時間與對手進度，下方為目前所在的條目"></picture>

## 玩法

1. 輸入暱稱並建立房間，把邀請連結傳給朋友，每個房間最多 8 人。
2. 系統隨機抽出兩位出題者，一位指定起點、一位指定終點。出題者可以自行輸入條目，或按「隨機」抽選。
3. 所有人按下「準備」後倒數 3 秒開始。只能點選條目內文的藍色連結，抵達終點條目即完成。

勝負方式有兩種，由房主選擇：

- **步數少者勝**：同步進行，每走一步都要等所有人跟上。步數最少者獲勝，步數相同時比用時。
- **搶先抵達**：各自進行，用時最短者獲勝。

用時不計入載入條目的時間，「步數少者勝」也不計入等其他人跟上的時間，網路快慢不影響勝負。

每局結束後按「再來一局」，出題者會依序輪替。

不想等人的話，也可以切到「單人練習」自己出題。成績會保存在瀏覽器裡，並可複製成績連結，讓朋友挑戰同一道題目。

## 特色

- **即時觀戰**：比賽中可看到每位對手的步數、所在條目與走過的路線，也可以直接打開對手正在看的頁面。
- **房主管理**：房主可設定勝負方式與規則（禁用上一頁、禁用 Ctrl+F），也可以移出玩家。房主離線超過 30 秒時，由下一位在線玩家接任。
- **房間聊天**：大廳、比賽中與結算畫面都能聊天。
- **防作弊**：每一步都由伺服器向維基百科核對連結是否確實存在，捏造的路線會被判定無效。
- **斷線續玩**：重新整理或斷線後，會自動接回原本的比賽與路線。
- **繁體中文**：條目一律以臺灣正體顯示，消歧義頁不能當作題目。
- 可切換淺色／深色（預設跟隨系統，維基百科條目內容也會跟著換），支援手機版面與系統的「減少動態效果」設定。

<table>
<tr><th>房間大廳與聊天</th><th>打開對手正在看的頁面</th></tr>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/lobby-dark.jpg"><img src="docs/images/lobby-light.jpg" alt="房間大廳：玩家名單、起點與終點、房間聊天"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/spectate-dark.jpg"><img src="docs/images/spectate-light.jpg" alt="觀戰面板：右側顯示對手目前所在的條目"></picture></td>
</tr>
</table>

開發、部署與技術架構，請看 [DEVELOPMENT.md](DEVELOPMENT.md)。
