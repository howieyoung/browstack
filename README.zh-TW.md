# Browstack

[English](README.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md)

**Browser + Substack** — 把你自己的瀏覽紀錄，變成一份設計精緻、隱私優先的個人週刊，像真正的電子報一樣寄進你的收件匣。

<p align="center">
  <img src="docs/images/sample-cover.jpg" width="420" alt="封面引擎以 New Yorker 插畫傳統生成的範例封面" />
  <br/>
  <em>每一期都有全新生成的封面——以 The New Yorker 的插畫傳統，<br/>把你那一週真正讀過的主題化為一個視覺隱喻。</em>
</p>

> ### ⚡ 最短路徑：三分鐘看到你的第 0 期
>
> ```bash
> git clone https://github.com/howieyoung/browstack.git && cd browstack
> npm install                          # 自動建立你的個人設定檔
> claude /login                        # 用你的 Claude 訂閱當 LLM（或改用 API key）
> npm run ingest && npm run enrich && npm run preview
> open out/browstack-issue-0.html      # 你的創刊預覽號！
> ```
>
> 這五步**不需要任何付費 API key**：用 Chrome 既有紀錄、Claude Code CLI 免額外金鑰、封面用隨庫附帶的預設插畫。想要 AI 生成專屬封面（OpenAI）與 email 自動寄送（Gmail）再看下方「一次性設定指南」即可。

### 🤖 或者，直接讓你的 AI Agent 幫你完成所有設定

Clone 之後，在這個資料夾打開 **Claude Code**（或 Codex、任何 coding agent），對它說：

> **「請掃描這專案並為我解釋該如何操作」**

專案隨附 [AGENTS.md](AGENTS.md)——一份 agent 會遵循的逐步安裝手冊，陪你完成所有設定：個人設定檔、LLM 登入、你的第一期刊物、封面金鑰、Gmail 寄送、Chrome extension、每週排程。它同時強制隱私規則（金鑰只進 macOS Keychain，絕不出現在對話中）。

## 為什麼做這個

你每天從社群動態點開無數文章，來不及看完，只能加進再也不會回去看的書籤清單。Browstack 的核心洞察：**瀏覽本身就是輸入**。你的瀏覽紀錄已經躺在本機——不需要任何「儲存」動作。Browstack 在本地讀取它、只留下知識型內容、為每篇寫出足以取代重讀原文的摘要，再編排成一份值得收藏的週刊。

**你是自己的出版商。** 每一期預設完全私密——任何對外發布永遠是逐條、明確的 opt-in。

## 運作方式

```
Chrome History ─┐
                ├→ 分類 → 增潤 → 封面 → 排版 → 寄送
Extension ──────┘  (知識過濾   (LLM     (藝術總監  (報頭、主題   (SMTP、
 (真實閱讀訊號)     ＋隱私      摘要)    ＋圖像     分組、摘要)    封面內嵌)
                    防火牆)              引擎)
```

- **Ingest** — 讀取 Chrome 本機的 History 資料庫（讀複本，因為 Chrome 執行中會鎖原檔）。開啟 Chrome 同步的話，手機的瀏覽紀錄會自動包含在內。
- **Extension（MV3）** — 只在「分頁可見＋近期有互動」時累積主動閱讀秒數，並在你閱讀的當下擷取正文（含登入牆內的內容）。**只與 `127.0.0.1` 通訊**——任何資料都不出你的機器。
- **分類** — 硬規則：非知識型內容無論停留多久都不入刊——八卦、彩券、購物／促銷、電影場次與訂票／訂位、活動報名、快查行為。任何關於*做某件事或買某件事*、而非*理解*的內容一律排除。敏感頁面（網銀、信箱、登入、政府個人業務）連儲存都不會。
- **增潤** — LLM 為每篇文章寫三個重點＋一句 takeaway，為每則社群貼文寫一句編輯脈絡——**用你實際閱讀的語言**（自動偵測；可在 `userConfig.ts` 用 `contentLanguage` 覆寫）。
- **封面** — LLM 藝術總監把本週內容濃縮成單一視覺隱喻，再由圖像引擎在固定的藝術規格下渲染（扁平絹印質感、有限色盤、慷慨留白、畫面內無文字）。
- **排版與寄送** — 雜誌報頭（期數№、日期區間、品牌字、小標）、主題分組摘要、一週圖譜，以及一句彙整本週主題的**閱讀摘要**（同時也會成為 email 的主旨）。每一條都標註**你那週實際讀了多久**——這正是它被選進本期的原因。透過你自己的 Gmail SMTP 寄出，封面以 CID 附件內嵌信件頂部。
- **無自我迴圈** — 出刊即封存（`published_in`）：已刊登的內容永不重複入選，即使你之後從週刊點回去重讀也一樣。

## 隱私原則

1. **Local-first。** 解析、過濾、排序全在本機完成；extension 唯一的網路對象是 `127.0.0.1`。
2. **先過濾、再上雲。** 為了挑出知識型內容，LLM 會看到當週候選頁面的標題和網站名稱；只有通過的頁面才會送出正文。網銀、信箱、登入、政府頁面永不離開機器——連本地資料庫都不儲存。
3. **金鑰存 macOS Keychain**，不放 dotfiles、不 export 到環境。
4. **發布逐條 opt-in。** 不存在自動對外發布的路徑。
5. **網頁一律視為不可信的輸入。** 文章裡可能藏有寫給 AI 的指令。負責摘要的 AI 沒有任何工具，無法執行指令，也碰不到你的檔案和帳號；試圖下指令的頁面不會收進週刊。詳見 [SECURITY.md](SECURITY.md)。

## 需求

- macOS 13+（使用 Keychain 與 `sips`；Linux/Windows 需小幅替換）
- Google Chrome（建議開啟 Chrome 同步——手機瀏覽會一併入刊）
- Node.js 20+
- LLM 擇一：[Claude Code CLI](https://claude.com/claude-code)（直接用你現有的訂閱）**或** Anthropic API key
- 選配：OpenAI API key（封面圖像渲染）、Gmail 帳號（寄送）

## 快速開始

```bash
git clone https://github.com/<你>/browstack.git
cd browstack
npm install                 # 會自動從範本建立 src/shared/userConfig.ts
$EDITOR src/shared/userConfig.ts   # 填入你的 email、Chrome profile、雜訊網域、你自己的社群帳號

npm run ingest              # 匯入並分類你的 Chrome 紀錄（純本機）
npm run stats               # 檢查：分類統計＋高價值內容候選
npm run enrich              # LLM 知識過濾＋摘要（LLM 設定見下）
npm run cover               # 生成本期封面（OpenAI 設定見下）
npm run preview             # 產出 out/browstack-issue-0.html——打開看！
npm run send                # 把這期寄給自己（Gmail 設定見下）
```

### Extension（真實閱讀訊號）

```bash
npm run build:ext
npm run serve               # 本機接收服務 127.0.0.1:8787——保持執行
```

打開 `chrome://extensions` → 開啟**開發人員模式** → **載入未封裝項目** → 選 `extension/` 資料夾。你主動閱讀超過 30 秒的頁面會被擷取（正文＋捲動深度＋實讀秒數）寫入本地資料庫；點圖示可看接收服務狀態與待送佇列。

`npm run schedule:weekly` 也會把接收服務安裝成常駐的 LaunchAgent（登入即啟、當掉自動重啟），不需要一直開著終端機跑 `npm run serve`。

## 一次性設定指南

### 1 · LLM 供應商

**方案 A — Claude Code CLI（預設，不用管理 API key）：**

```bash
claude /login    # 在終端機執行一次即可
```

**方案 B — Anthropic API：** 把 `src/config.ts` 的 `llm.provider` 改為 `"anthropic"`，並提供 `ANTHROPIC_API_KEY` 環境變數。

### 2 · 封面生成金鑰（onboarding 時就設定）

**封面是讓每一期「活起來」的關鍵——請務必設定。** 全新 clone 隨庫附帶一張預設封面（`assets/cover-default.jpg`，即創刊號的封面藝術），所以你永遠不會沒有封面；但**每一期都會沿用同一張圖**。想讓每期依那一週真正讀過的內容生成**專屬封面**，需要兩把金鑰：

- **一個 LLM（藝術總監）**——就是步驟 1 已設好的 Claude Code CLI 或 Anthropic API。它讀本週主題、設計出單一視覺隱喻與出圖 prompt。
- **一把 OpenAI 金鑰（渲染器）**——用 `gpt-image-2` 把 prompt 畫成完成的插畫。

沒有 OpenAI 金鑰時，Browstack 會後備改由你的**訂閱制 LLM 親自把封面畫成 SVG 插畫**（最強模型＋高思考等級）——每一期依然有自己的專屬封面；OpenAI 渲染器只是能產出更精緻的點陣畫。隨庫預設封面僅為最後保底。

先到 [platform.openai.com](https://platform.openai.com) **建立專屬 Project 與金鑰，並設每月花費上限**（每週一張圖花費極低，$10 上限已非常寬裕）。然後存進 Keychain——注意指令**開頭加一個空格**，可避免金鑰被寫進 shell 歷史：

```bash
 security add-generic-password -s browstack-openai -a "$USER" -w '<你的金鑰>' -U
```

`npm run cover` 會自動讀取（若有設 `OPENAI_API_KEY` 環境變數則優先）。不要把金鑰放 `~/.zshrc`——純文字躺在磁碟、被每個程序繼承，而且 dotfiles 同步是最經典的外洩途徑。

### 3 · 寄送用的 Gmail SMTP（macOS Keychain）

只需設定一次：

1. [Google 帳戶 → 安全性 → 兩步驟驗證 → 應用程式密碼](https://myaccount.google.com/apppasswords)——產生一組（名稱隨意，例如 `browstack`）。
2. 終端機（開頭記得加空格）：

```bash
 security add-generic-password -s browstack-smtp -a you@example.com -w '<16碼應用程式密碼>' -U
```

3. `npm run send` → 週刊連封面一起寄進你的收件匣。（Email client 不吃 `data:` URI 圖片、但吃 CID 附件——Browstack 用的正是後者。）

### 4 · 每週自動出刊（launchd）

一行指令把完整流程——`ingest → enrich → cover → send`——排成 macOS LaunchAgent：

```bash
npm run schedule:weekly                        # 預設每週六 08:17
npm run schedule:weekly -- --day 1 --hour 9    # 例：每週一 09:00（--day 0–6，0 = 週日）
```

- 在你登入的使用者 session 中執行，因此 Keychain（LLM／OpenAI／SMTP 金鑰）都可用。
- 排程時間 Mac 在睡眠？launchd 會在下次喚醒時補跑。
- 封面渲染失敗（例如未設 OpenAI 金鑰）不會擋出刊——沿用上一張封面。
- LLM 偶發失敗也不會殺掉整期：分類改為分批進行、每批各自重試，仍失敗的批次跳過而非拖垮整期，刊物以已增潤的內容照常出刊；空刊物絕不寄出。
- 排程共三個時段：週六主跑（08:17）、當日重試（20:17）、次日補跑（週日 08:17）；只要有一次成功，之後的時段一律自動跳過。致命失敗會發 macOS 通知，同時寄一封 email 給你（第一次出事就寄，問題持續時最多每 6 天提醒一次），絕不無聲。（第三個時段的由來：曾發生同一天兩個時段都撞上 LLM 逾時而整週開天窗——分類呼叫現已改為分批並各自重試，機率已降低，但多一次隔天的機會不需要你費心，何樂不為。）
- 每天 09:37 檢查 Claude CLI 是否仍能正常使用。它的登入每隔一段時間就會到期，每天使用也不會延長，所以會從到期前一週開始提醒你執行 `claude /login`（macOS 通知加 email）。
- 內建品管：擷取空殼（正文 < 300 字）與重複社群貼文自動降級；百科／字典快查一律不入選。
- 漏了一週以上（例如出門期間登入過期）？`npm run backfill` 會把每個漏掉的週各自補成一期，不會併成一期——詳見 [AGENTS.md](AGENTS.md)。
- 日誌在 `data/logs/weekly.log`；隨時可手動出刊：`npm run weekly`。
- 解除全部（三個 agent）：`for a in weekly heartbeat serve; do launchctl bootout gui/$UID/com.browstack.$a; rm ~/Library/LaunchAgents/com.browstack.$a.plist; done`

### 期數與典藏

每一期都有編號並永久留存：№0 是創刊預覽號，之後每一期以編號 №N 呈現——進展由期數本身傳達。`send` 成功即封刊，下一次產出自動開新的一期並生成新封面。

**你的閱讀，一座可瀏覽的櫥窗。** 每封每週刊物信裡都有一個 **「開啟你的典藏」** 按鈕，連到一個本機頁面——由那個常駐於 `127.0.0.1:8787` 的接收服務端出——把歷來每一期掛成一面封面牆：指到哪一期，它的封面就像海報一樣放大在頁面一側，並附上那週的閱讀摘要、深讀與迴響則數和閱讀時間。頁面即時從你的資料庫重建（所以連只用 email 收過的期數也有完整網頁版）。因為典藏由你自己的機器端出：

- 這個按鈕只在**同一台 Mac、且接收服務運行時**有效（由 `npm run schedule:weekly` 安裝）。在手機或任何其他裝置上都是死連結——這是刻意的設計；你的閱讀永不離開這台機器。
- 連結帶有一個 **capability token**——請把它當成帳號憑證看待（見 [SECURITY.md](SECURITY.md)）。隨時可用 `npm run token:rotate` 更新（舊信件的按鈕即刻失效，下一期會帶新的）。
- 不想翻信件？`npm run archive:open` 直接在瀏覽器開啟典藏。

刊物同時也累積在磁碟上：`out/`（每期的網頁版＋email 版）、`assets/covers/`（每期一張封面），並有靜態索引 `out/index.html`。某週封面渲染失敗時，email 沿用上一期封面；典藏則顯示各期自己的封面（或隨庫預設封面），絕不張冠李戴用到別期的插畫。典藏頁使用的是較小的封面副本，暫存在 `data/cache/covers/`，這個資料夾可以放心刪除。

## 編輯原則

- **知識性是硬門檻。** 娛樂八卦、彩券、購物促銷、電影場次與訂票／訂位、活動報名、字典式快查，無論停留多久一律排除——任何關於*做某件事或買某件事*、而非*理解*的內容。
- **你自己的貼文是產出，不是閱讀。** 把你的帳號填進 `ownSocialHandles`，你自己發的內容（Threads、Instagram、Facebook、X、LinkedIn）就會被排除——你一定會反覆看自己剛發的貼文，不排除的話光靠停留時間，你自己的文章就會變成當週閱讀榜首。比對是逐一帳號精準比對，所以只是提到你的貼文仍算別人的創作、照常入選。
- **摘要要能取代原文。** 每篇三個重點（各 ≤ 42 字）＋一句 takeaway（≤ 32 字）。
- **刊物即藝術品。** 固定色盤、serif 報頭、期數編號——美感讓人打開它，內容品質讓人讀完它。

## 語言

Browstack 具備語言感知能力。**生成內容**——主題標籤、摘要、每週閱讀摘要與封面概念——會以你實際閱讀的語言撰寫，並從你的瀏覽自動偵測（Chrome 的頁面語言標記，若無則以文字書寫系統啟發式判斷）。想強制指定，可在 `src/shared/userConfig.ts` 設定 `contentLanguage`（BCP-47 代碼如 `"en"` / `"ja"` / `"zh-TW"`、語言名稱，或 `"auto"`）。圖像生成 prompt 一律維持英文（圖像模型需要英文）。**固定 UI**——期刊外框、email 與典藏櫥窗——已在地化為英文與繁體中文，其他語系則以英文為後備。

## Roadmap

- 計分 v2：實讀訊號進入主排序；主題正規化
- 策展 UI：挑選條目、加上你自己的觀點、選擇性對外發布
- 發行通路：自有名單（SMTP/SendGrid）、Ghost/Buttondown 匯出

## 授權

[MIT](LICENSE)
