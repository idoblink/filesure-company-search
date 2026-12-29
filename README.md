# FileSure Company Search

Static search page over 600 synthetic Indian companies (`public/data/companies.csv`), built for CAs, lawyers, and business owners.

## Stack

- Vite + TypeScript (no UI framework) + plain CSS
- Vitest for unit tests
- GitHub Pages via GitHub Actions (base path `/filesure-company-search/`)

## Commands

On Windows PowerShell (if `npm.ps1` is blocked by execution policy), use `npm.cmd`:

```powershell
npm.cmd install
npm.cmd run dev
npm.cmd test
npm.cmd run build
npm.cmd run profile-csv
```

## Layout

- `public/data/companies.csv` — source dataset (read-only; never edit)
- `src/` — application code (search logic kept separate from UI code)
- `scripts/profile-csv.mjs` — repeatable CSV data profiling script
- `ai-chats/` — AI steering logs
- `AGENTS.md` — project requirements, rules, and CSV findings
