> [!CAUTION]
> **RETIRED / ARCHIVED (2026-12-17)**
> 本專案已正式退役並停止維護，由原生 Tauri v2 + Rust 桌面遙測座艙 **[`agy-cockpit`](../agy-cockpit/README.md)** 全面接手（無需本機 `:9751` HTTP 常駐伺服器與瀏覽器頁面）。本倉庫僅保留歷史參考。

# AGY 監測 (`agy-lens-zh-tw`)

[![CI](https://github.com/a0961234432-bot/agy-lens-zh-tw/actions/workflows/ci.yml/badge.svg)](https://github.com/a0961234432-bot/agy-lens-zh-tw/actions/workflows/ci.yml)

> **English Summary**: An unofficial, zero-dependency, zero-LLM-token, strictly read-only Traditional Chinese (`zh-TW`, Taiwan phrasing) local observability & 16-bit RPG telemetry dashboard for **Google Antigravity**. Built with pure Node.js ESM (`node:sqlite` `{ readOnly: true }`, `node:http` + SSE), binds strictly to `127.0.0.1:9751`, avoids touching `~/.gemini/config` or `app.asar`, and provides real-time 1A Subagent/Swarm hierarchy, 1B Trace/Artifacts/Git Snapshot Diff replay, and 1C Context window & Prompt Cache heat monitoring.

---

> [!WARNING]
> **非官方社群專案免責聲明 / Unofficial Community Project Disclaimer**
> 本專案為獨立社群開發之本機觀測工具，與 Google / Antigravity 官方無任何隸屬或合作關係。工具不修改 `app.asar`、不開啟除錯埠、不注入任何 Prompt / `SKILL.md` / `GEMINI.md`，僅以嚴格唯讀方式（`readOnly: true`）讀取 `~/.gemini/<flavor>/` 本機索引與對話軌跡，並僅於 `127.0.0.1:9751` 提供純本地網頁控制台。

---

## 核心特色

- **1A — Subagent 與 Swarm 階層觀測**：
  - 直接解析 `conversation_parents` 與 `.system_generated/swarm/`、`messages/`、`tasks/`，呈現主代理人、子代理人與 Swarm 成員即時分工與狀態。
- **1B — 執行軌跡、活躍階段與 Git Snapshot Diff 回放**：
  - 增量 byte-offset 讀取 `transcript.jsonl`（必要時按行按需讀取 `transcript_full.jsonl`），即時顯示 `USER_INPUT`、`PLANNER_RESPONSE`、`Thinking`、`Tool Calls`、活躍階段進度條與最新產物快速預覽抽屜。
  - 透過 `--no-optional-locks` 與 `GIT_OPTIONAL_LOCKS=0` 只讀呼叫 `git -C` 檢視對話快照 Diff（嚴格白名單驗證 `conversation_id` 與 commit hash）。
- **1C — Context 水位與 Prompt Cache 熱度監控**：
  - 支援 Gemini（`512k` / `1M`）、Claude、OpenAI 模型視窗與 Cache 有效視窗（例如 Gemini `5m` warm / `30m` cooling），並依歷史 `CHECKPOINT` 中位數預估 Auto-Compaction 警戒線與剩餘步數。
- **16-bit RPG × 工程雙標控制台**：
  - 純本地 Canvas 像素舞台、Chiptune 音效（Web Audio API，純本地合成）與工程數據雙向聯動，零外部圖片、零字型 CDN、零遠端連線。
- **零外部依賴純 Node.js ESM**：
  - 零 `node_modules`、免 `npm install`，直接採用 Node.js 內建 `node:sqlite`、`node:http`、`node:fs` 與 `node:test`。

---

## 系統架構

```mermaid
flowchart LR
  G["~/.gemini/&lt;flavor&gt;/<br/>SQLite WAL · Brain · Git Snapshot"] -->|"Strict Read-Only<br/>({ readOnly: true } / --no-optional-locks)"| C["core/*.mjs<br/>paths · db · transcript · swarm · snapshot · watcher"]
  C -->|"Incremental Polling + ETag"| S["server/app.mjs<br/>127.0.0.1:9751 HTTP + SSE + Strict CSP"]
  S -->|"Local Static Assets"| W["web/<br/>16-bit RPG x 工程雙標控制台"]
  L["launcher/<br/>start.bat · stop.bat · agy-ctl.mjs"] -->|"Loopback & Port Guard"| S
```

---

## 硬性安全紅線

1. **0 額外 Token**：不向專案或使用者目錄寫入 `SKILL.md`、`AGENTS.md`、`GEMINI.md`、`rules/`、`agents/`、`hooks.json`、`mcp_config.json`，亦不讀取 `GEMINI_API_KEY` / `GOOGLE_API_KEY`。
2. **嚴格 Read-Only**：所有 SQLite 連線皆以 `{ readOnly: true }` 開啟並於 `finally` 立即 `close()`；絕不寫入 `~/.gemini/*/brain/` 或觸碰 `~/.gemini/config/`。
3. **零外連與嚴格 CSP**：所有 HTML / CSS / JS / Canvas 動畫與 Web Audio 音效皆 100% 本地託管，不連任何外部 CDN 或遙測端點。
4. **本機迴環與保留埠防撞**：強制僅綁定 `127.0.0.1`（預設 `9751`），硬編碼拒絕 `0.0.0.0` 及保留埠 `9749`（`codebase-memory-mcp`）、`9750`（`cbm-lens-zh-tw`），違規立即以 exit code `2` 中止。

---

## 系統需求

- **Node.js**：`>= 22.13`（建議 **Node.js 24+**，原生穩定內建 `node:sqlite`，無須 `npm install`）
- **作業系統**：
  - **Windows 10 / 11**：完整支援雙擊 `.bat` / PowerShell / `pythonw.exe` 無黑窗啟動器與桌面捷徑安裝
  - **macOS / Linux**：核心引擎與 Web 控制台跨平台相容，可直接以 `node server/app.mjs` 啟動

---

## 快速使用

1. **取得專案**（無須 `npm install`）：
   ```powershell
   git clone https://github.com/a0961234432-bot/agy-lens-zh-tw.git
   cd agy-lens-zh-tw
   ```
2. **Windows 一鍵啟動**：
   - 雙擊 **`launcher\start.bat`**（或執行 `node launcher/agy-ctl.mjs start`），啟動後自動開啟瀏覽器前往 `http://127.0.0.1:9751`。
   - 關閉服務：雙擊 **`launcher\stop.bat`**（透過 `POST /api/admin/shutdown` 搭配本機 `state.json` token 優雅關閉）。
   - 查看狀態：雙擊 **`launcher\status.bat`**。
   - 建立桌面與開始功能表捷徑（選用）：雙擊 **`launcher\install_shortcut.bat`**。
3. **跨平台 / 手動前景啟動**：
   ```bash
   node server/app.mjs --port 9751
   ```

---

## 測試驗證

```bash
node --test test/*.test.mjs
```

- 涵蓋倉庫衛生與紅線測試（`security-and-ports.test.mjs`）、唯讀 SQLite 與 1A Swarm 階層（`db-and-swarm.test.mjs`）、增量 Transcript 與 1C 計算公式（`transcript-and-1c.test.mjs`）、Git Snapshot 與 HTTP/SSE 端點（`snapshot-and-server.test.mjs`）。
- 若執行環境中不存在本機 `~/.gemini` 安裝資料（例如 CI Runner），`test/readonly-live-smoke.test.mjs` 會自動標記為 `skipped` 而不誤報失敗；在本機存在 Antigravity 資料時則會執行完整零寫入實況稽核。

---

## 延伸閱讀與貢獻

- 架構藍圖與資料契約：[PROJECT_BLUEPRINT.md](PROJECT_BLUEPRINT.md)
- 貢獻指南與編碼規範：[CONTRIBUTING.md](CONTRIBUTING.md)
- 授權條款：本專案採用 [Apache License 2.0](LICENSE) 授權。
