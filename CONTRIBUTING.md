# 貢獻指南 (`CONTRIBUTING.md`)

歡迎為 `agy-lens-zh-tw` 提交 Bug 修復、繁體中文（台灣慣用語）介面優化、效能改善或測試強化。請在動手前詳閱以下硬性紅線與編碼規範。

## 硬性安全與架構紅線（不可違反）

1. **0 額外 Token／零依賴原則**：
   - 禁止引入任何外部 `npm` 套件或建立 `node_modules/`。
   - 禁止新增 `SKILL.md`、`AGENTS.md`、`GEMINI.md`、`rules/`、`agents/`、`hooks.json`、`mcp_config.json`。
   - 禁止在程式碼中讀取或參考 `GEMINI_API_KEY` / `GOOGLE_API_KEY`，亦禁止發起任何外部網路請求或引入外部 CDN。
2. **嚴格 Read-Only**：
   - 所有 `node:sqlite` 連線必須傳入 `{ readOnly: true }` 並於 `finally` 立即 `close()`。
   - 呼叫 `git` 必須使用 `execFile` 陣列參數，並帶入 `--no-optional-locks` 與 `GIT_OPTIONAL_LOCKS=0`，且必須通過 `conversation_id` / commit hash 白名單檢查。
   - 絕對不可寫入 `~/.gemini/`（含 `brain/` 與 `config/`）。
3. **本機迴環與保留埠紅線**：
   - 伺服器僅允許綁定 `127.0.0.1`，嚴禁改為 `0.0.0.0`。
   - 必須持續拒絕保留埠 `9749` 與 `9750`（啟動時直接回傳 exit code `2`）。
4. **前端 DOM 安全**：
   - 遵守嚴格 CSP，禁止在 `web/` 中使用 `innerHTML`、`outerHTML`、`insertAdjacentHTML` 或 `document.write`。

## 檔案編碼規範（Windows 11 相容性）

`test/security-and-ports.test.mjs` 會自動強制稽核以下編碼規則：

- **`.ps1` 檔案**：必須為 **100% 純 ASCII**（每個 byte 皆須 `<= 0x7F`），避免繁中 Windows PowerShell 5.1（CP950）解析異常。
- **`.json` / `.mjs` / `.html` / `.css` / `.js` 檔案**：必須為 **無 BOM 的 UTF-8**。

## 提交 PR 前驗證清單

送出 Pull Request 前，請於專案根目錄執行完整測試套件並確認全部通過（不可有 `fail`）：

```bash
node --test test/*.test.mjs
```

## 請勿提交的本地檔案

`.gitignore` 已排除以下本機執行產物與個人工作交接檔，請勿強制加入追蹤：

- `state.json`、`*.pid`、`*.log`、`.tmp/`
- `node_modules/`
- `HANDOFF.md`
- `.DS_Store`、`Thumbs.db`
