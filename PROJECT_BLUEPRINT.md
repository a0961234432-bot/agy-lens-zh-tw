# AGY監測（`agy-lens-zh-tw`）技術設計藍圖與實戰知識庫

> **定位**：100% 繁體中文（台灣）、零 Token 負擔、嚴格 Read-Only、零外連的 Google Antigravity 本機全合一可觀測性套件，完全由 Antigravity 原生設計與開發。

---

## 1. 已鎖定核心決策（`/grill-me` 5 大共識）

| 決策維度 | 鎖定方案 | 設計理由 |
| :--- | :--- | :--- |
| **1. 產品定位** | **全合一監控套件**（1A + 1B + 1C） | 單一控制台整合 **1A**（Subagent/Swarm 階層與訊息流）、**1B**（Trace / Artifacts / Git Snapshot Diff 回放）與 **1C**（Context 512k/1M 水位、Prompt Cache 熱度與 Auto-Compaction 警戒線）。 |
| **2. 系統拓撲** | **單核心雙介面分期架構** | 抽離共用純唯讀解析引擎 `core/*.mjs`。**Phase 1** 先交付零侵入本機 Web 控制台（`127.0.0.1:9751`，自動追隨活躍對話 + Windows 無視窗啟動器）；**Phase 2** 再提供可選輕量 Sidecar（僅呈 1C+1A 摘要並可一鍵開啟完整 Web 介面）。 |
| **3. 技術棧** | **純 Node.js ESM 零外部依賴** | 採用 `Node.js >= 22.13 / 24+`，原生內建 `node:sqlite`（支援 `{ readOnly: true }`）、`node:http` + SSE、`node:fs`、`node:test`，無需 `npm install` 與 `node_modules`，不受 PowerShell `npm.ps1` 執行策略限制，且與 Phase 2 `sidecar_sdk` 100% 共用模組。 |
| **4. 範圍切分** | **精實 MVP 優先** | Phase 1 聚焦「即時 SSE + 增量解析 + 繁中 1A/1B/1C 聯動畫面 + 9751 迴環防撞 + Windows 啟動器」；FTS5 全文檢索、跨對話成本統計、單檔匯出與 Phase 2 Sidecar 排入後續里程碑。 |
| **5. 專案落點** | **`agy-lens-zh-tw/`** | 獨立 Git 倉庫，命名對齊既有 `cbm-lens-zh-tw`，與 `antigravity-zh-tw` 完全隔離。 |

---

## 2. 硬性紅線（Negative Constraints）

1. **0 額外 Token**：本專案不向 Antigravity 注入任何 `SKILL.md`、`AGENTS.md`、`GEMINI.md`、`rules/`、`agents/`、`hooks.json`、`mcp_config.json`；後端不內建任何 LLM API 呼叫，啟動與運作時絕不讀取 `GEMINI_API_KEY` / `GOOGLE_API_KEY`。
2. **嚴格 Read-Only**：
   - SQLite 必須以 `new DatabaseSync(dbPath, { readOnly: true })` 開啟。
   - 永不寫入 `~/.gemini/*/brain/`（不產生 `summary.json`、`short_title.txt`）。
   - 不改 `app.asar`、不開 Electron Debug Port；Phase 1 永不觸碰 `~/.gemini/config/`。
3. **零外連（100% 本機）**：無任何遙測、無 GitHub 自動更新輪詢、無外部 CDN（所有 CSS / JS / SVG / 字型均 100% 本地靜態託管並配置嚴格 CSP Header）。
4. **迴環與保留埠防撞契約**：
   - 強制僅綁定 `127.0.0.1`（嚴禁 `0.0.0.0`，避免 Windows 防火牆彈窗與區網暴露）。
   - 硬編碼拒絕佔用 `9749`（保留予 `codebase-memory-mcp`）與 `9750`（保留予 `cbm-lens-zh-tw\launcher.pyw`）；預設埠號 **`9751`**，並支援 `--port` 覆寫。

---

## 3. Antigravity 底層資料契約（Windows 11 本機實證 Schema）

### 3.1 SQLite 對話索引庫
路徑：`~/.gemini/<flavor>/conversation_summaries.db`（支援多 flavor 偵測：`antigravity`、`antigravity-cli`、`antigravity-ide`、`jetski`）。該資料庫在宿主執行期採 WAL 模式，**必須只讀掛載**：

```js
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(dbPath, { readOnly: true });
```

實測資料表與關鍵欄位：
- **`conversation_summaries`**：
  `conversation_id` (PK), `title`, `preview`, `step_count`, `last_modified_time`, `workspace_uris`, `status`, `source`, `project_id`, `agent_name`, `parent_conversation_id`, `nesting_depth`, `battle_id`, `winning_conversation_id`, `not_fully_idle`, `killed`, `last_user_input_time`, `last_user_input_step_index`, `app_data_dir`, `raw_summary`, `group_id`。
- **`conversation_parents`**：`(conversation_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL)` — 用於直接建立 1A Subagent 階層樹。
- **`conversations_fts`**（SQLite FTS5 虛擬表）：索引 `title, workspace, project, user_body, agent_body`（Phase 2 全文檢索可直接唯讀複用）。

### 3.2 Brain 對話目錄結構
路徑：`~/.gemini/<flavor>/brain/<conversation-id>/`
- **Artifacts**：頂層 `*.md` 與 `*.md.metadata.json`、`scratch/`、`.user_uploaded/`。
- **執行軌跡（Transcript）**：
  - `.system_generated/logs/transcript.jsonl`（精簡版主日誌）
  - `.system_generated/logs/transcript_full.jsonl`（當 `truncated_fields` 非空時，依行號按需讀取對應完整步驟，避免一次載入巨型檔案）
  - 實證 Step JSON 鍵值：
    - `USER_INPUT`：`step_index, source, type, status, created_at, content, truncated_fields`
    - `PLANNER_RESPONSE`：`step_index, source, type, status, created_at, model, input_tokens, cache_read_tokens, output_tokens, thinking, tool_calls`
    - `GENERIC` / `SYSTEM_MESSAGE` / `CHECKPOINT`（壓縮節點，供計算歷史 Auto-Compaction 水位中位數）
- **1A Subagent 與 Swarm**：
  - `.system_generated/subagents/`、`.system_generated/messages/`、`.system_generated/tasks/`、`.system_generated/steps/<n>/output.txt`
  - `.system_generated/swarm/`（含 `swarm.json`、`members.json`、`plan.json`、`board.jsonl`）
- **1B Git Snapshot Diff**：
  - 若 `<brain>/<id>/.git` 存在，透過白名單驗證後的安全子行程呼叫 `git -C <convDir> log / show / diff`（嚴禁殼層字串拼接，必須使用 `execFile` 陣列參數與 `conversation_id` / `commit` 格式正則白名單）。

### 3.3 Context 水位與 Prompt Cache 計算規格（1C）
- **視窗上限**：Gemini 4 家族在 Antigravity 預設 `512,000` tokens（若模型識別為 1M 視窗則採 `1,000,000`）；支援超過 100% 溢位提示與剩餘步數預估。
- **Cache 熱度家族視窗**：
  - Gemini：`5m` warm / `30m` cooling
  - Claude：`5m` 倒數計時視窗
  - OpenAI：`5m` warm / `10m` cooling
- **增量解析與零浪費輪詢**：維護每支 `transcript.jsonl` 的 `(inode, size, mtimeMs, byteOffset)`；僅讀取新增位元組，若檔案縮水或截斷則自動歸零重讀；搭配 ETag 與 Server-Sent Events (SSE) 推送至前端，確保閒置時 CPU 近乎為零。

---

## 4. 前期實戰避坑與 Windows 11 經驗總結（Lessons Learned）

1. **為何採「Web 優先、Sidecar 列 Phase 2」**：
   - 實測 `agy v1.3.5` 的 `GetAllPlugins` 雖可回報工作區 `.agents/plugins/`，但實際側欄 Sidecar 進程與 `sidecar_data` 運行會牽涉 `~/.gemini/config/plugins/` 與 `~/.gemini/config/config.json`，且 `sidecar_data/<id>/events/` 會高頻落盤大量事件、`agy plugin uninstall` 會在 `~/.gemini/config/` 留下未追蹤的 `import_manifest.json`（註：`plugins/` 與 `config.json` 已於 `.gitignore` 排除，且絕不可手改 `config.json`）。
   - Phase 1 先以獨立本機 Web 控制台落地，可達成 **100% 零全域污染、寬螢幕看 Git Diff 與 Subagent 樹不擁擠**。
2. **Windows 11 / PowerShell 5.1 必避陷阱**：
   - 本機 PowerShell 預設原則會阻擋 `npm.ps1`；採用**純 Node.js ESM 零依賴**可徹底繞開此限制（若偶須執行 npm 應使用 `npm.cmd`）。
   - PowerShell 5.1 在繁中 CP950 環境讀取無 BOM 的 UTF-8 `.ps1` 若含中文註解/字串會導致字元損壞或語法失敗 → **所有 `.ps1` 一律維持純 ASCII（或 UTF-8 with BOM）**；JSON 檔則必須 UTF-8 **無 BOM**。
   - 代理人的 `run_command` 結束時 Windows Job Object 會連帶回收子程序；長駐背景服務須提供獨立的 Windows 無視窗啟動器（如 `pythonw.exe` 或 `wscript`/detached launcher）供使用者啟停。
   - `agy plugin validate <path>`（`v1.3.5`）無 `--strict` 旗標；PowerShell 對 `curl.exe -d '{...}'` 會剝除內層雙引號，應改用 stdin `--data-binary @-`。
   - 埠號冪等啟動檢查**必須比對佔用者的實際執行檔路徑**，避免將佔用鄰近埠的既有服務（如 `9750` 上的 `cbm-lens-zh-tw`）誤判為自身服務。
3. **V&V 測試防呆鐵律（來自獨立稽核實戰教訓）**：
   - 禁止套套邏輯斷言（例如 `A || B` 中 `B` 已被前置斷言保證為真）。
   - 禁止靜默 fallback 掩蓋目標資料未命中（例如查不到目標 flavor 卻自動退回測其他資料並印 `PASS`）。
   - 嚴格以公開接縫（Public Seams：HTTP API、真實唯讀 SQLite fixture、進程埠號與檔案寫入零差異檢查）執行 Fail-First 驗證。

---

## 5. 目標專案架構設計（Target Module Layout）

```text
agy-lens-zh-tw/
├── .gitignore
├── PROJECT_BLUEPRINT.md       # 本技術藍圖（SSOT 規格起點）
├── HANDOFF.md                 # 新對話開工交接單
├── package.json               # "type": "module"，零 dependencies，僅宣告 node >= 22 測試腳本
├── core/                      # 100% 純唯讀、零外部依賴解析引擎（Phase 1 & Phase 2 共用）
│   ├── paths.mjs              # 探索 ~/.gemini/<flavor>/ 與路徑白名單防穿越檢查
│   ├── db.mjs                 # node:sqlite { readOnly: true } 查詢對話、父子樹與 FTS5
│   ├── transcript-parser.mjs  # 增量 byte-offset 解析、Context 512k/1M、Cache 熱度與 Compaction 學習器
│   ├── swarm-reader.mjs       # Subagent 樹與 .system_generated/swarm、messages 彙整
│   ├── snapshot-reader.mjs    # 只讀 git -C log/show/diff 封裝
│   └── watcher.mjs            # 輕量變更偵測與活躍對話自動追蹤
├── server/
│   └── app.mjs                # 127.0.0.1:9751 HTTP + SSE 伺服器、保留埠防撞表與嚴格 CSP
├── web/                       # 100% 繁體中文原生 ESM/HTML/CSS 介面（零打包、零外部 CDN）
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── launcher/                  # Windows 11 啟停器與可選無視窗/捷徑包裝（純 ASCII .ps1 / pythonw）
├── test/                      # node --test 單元、整合與 Fail-First 紅線測試（含合成 fixture）
└── sidecar/                   # [Phase 2] 極薄 sidecar_sdk 轉接層（直接複用 ../core/*.mjs）
```

---

## 6. Phase 1 MVP 客觀完成定義（`Done means`）與測試接縫

1. **D1（零依賴與測試全綠）**：專案無 `node_modules`，`node --test` 執行 `test/*.test.mjs` 全數通過，且含至少 1 組針對「套套邏輯/防寫入/保留埠阻擋」的 Fail-First 邊界測試。
2. **D2（迴環與防撞護欄）**：伺服器僅監聽 `127.0.0.1:9751`（拒絕綁定 `0.0.0.0`），傳入 `--port 9749` 或 `--port 9750` 必須立即以非零 Exit Code 中止；回應皆含禁止外連之 CSP Header。
3. **D3（嚴格 Read-Only 實證）**：所有測試與實機連線前後，`~/.gemini/` 下檔案數量、雜湊與 SQLite `conversation_summaries.db` 未被新增或改寫，且全域 `~/.gemini/config` 維持零變更。
4. **D4（1A + 1B + 1C 真實功能覆蓋）**：本機開啟 `http://127.0.0.1:9751` 可正確列出真實對話、呈現 Subagent 階層（1A）、Transcript/Thinking/ToolCalls 與 Git Snapshot Diff（1B），以及 Context 水位與 Cache 熱度（1C），且支援 SSE 自動追隨最新活躍步驟。
5. **D5（獨立 V&V 通過）**：經 `/eng-spec-verifier` 與獨立上下文 `vv-auditor`（具終端實測權限）執行非作者視角複驗，取得 `PASS`（或附人工 UI 盲點說明之 `PASS+NOTES`）。
