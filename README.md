# Company Search

Live site: **https://idoblink.github.io/filesure-company-search/**

Static search page over **600 synthetic Indian companies** (`public/data/companies.csv`). All companies on the page are made up; this project is not affiliated with FileSure or the Ministry of Corporate Affairs.

## What it does

- Searches by company **name**, **former name** (`old_name`), or **company number (CIN)**, including common abbreviations (`Pvt Ltd`), spacing differences, and spelling mistakes.
- Filters results by **state** and **status** (AND logic), with a clear-all link and a notice when active filters hide matching companies.
- Shows enough detail on each card to distinguish duplicate names (`name`, `company_number` with copy button, `state`, `status` as text + colour, incorporation date, paid-up capital, `old_name` when present, and match reason).
- Highlights near-miss CINs as **not an exact match** with the differing character position(s).
- Paginates results with **Show more** (`24` per batch) and syncs query and filters in the URL (`?q=...&state=...&status=...`).
- Handles loading, CSV load failure (with retry), empty input (browse view), punctuation-only queries, generic/filler-only queries, no-match results, and queries longer than `120` characters.

## Run and test

Requires Node.js (CI uses Node `26`). On Windows PowerShell, use `npm.cmd` if `npm.ps1` is blocked.

```sh
npm install
npm run dev          # local dev server (/filesure-company-search/)
npm test             # Vitest unit + recall tests (44 tests)
npm run build        # tsc --noEmit && vite build
npm run profile-csv  # reproduce CSV profiling stats
```

## How search matches and ranks

**CIN-like queries** (full CIN format, or starting with `U`/`L` with ≥ 10 alphanumeric characters after stripping spaces/hyphens):
1. Exact match on `company_number` → `Exact CIN match`.
2. Otherwise, computes OSA (optimal string alignment) distance across all CINs, keeps only candidates at the **smallest distance ≤ 2**, caps the list at **5** (`MAX_NEAR_CIN_RESULTS`), and labels them as not an exact match with differing character positions.

**Name, former name, and partial queries** (highest tier wins per company):
1. **Exact name** (normalized full name after expanding `pvt`/`ltd`)
2. **Core name** (ignores legal suffixes, `india` / `(India)`, and fillers like `Co`, `M/s`, `and`; companies whose legal suffix matches the typed one rank first)
3. **Compact spacing match** (handles extra or missing spaces, e.g. `Blue Peak Software`, `Bluepeakinfra`)
4. **Former name match** (exact, core, or compact match on `old_name`)
5. **CIN fragment** (substring match on `company_number` when length ≥ 4)
6. **Token / prefix match** (all core query tokens match exact or prefix on `name` or `old_name`)
7. **Compact prefix match** (compact core prefix when length ≥ 4)
8. **Fuzzy match** (OSA distance governed by `Math.min(typed.length, stored.length)`: `≤ 4` exact or 1 adjacent swap; `5–8` distance `≤ 1`; `≥ 9` distance `≤ 2`). When at least one other query token matched exact/prefix, short words (`3–4` chars) allow 1 edit. Compact-core fuzzy matching allows distance `1` (`length ≥ 6`) to handle spacing + 1 typo without crossing the `Aarohan` ↔ `Manthan` gap (distance `3`).

Ties sort deterministically by `name`, `state`, and `company_number`. Close-spelling labels preserve the user's capitalization (e.g. `Close spelling: "Yashodep" → "Yashodeep"`).

## Key decisions

- **Hand-written matcher, zero runtime dependencies**: rules and thresholds are explicit, with unit tests for the main cases.
- **No backend**: Vite + TypeScript + plain CSS, loading `data/companies.csv` relative to `import.meta.env.BASE_URL`, deployed via GitHub Actions to GitHub Pages.
- **Separation of concerns**: pure CSV and search logic live in `src/data/` and `src/search/` (no DOM calls). Thin UI rendering lives in `src/ui/` using `document.createElement` and `textContent` (no `innerHTML`).

## Fixes made after testing

- **Legal-suffix tie-break**: `Harbourly Electricals Private Limited` initially ranked `India Limited` before `India Private Limited` alphabetically. Added a suffix-match tie-break within `core-name`, verified in both directions (`Private Limited` and `India Limited`).
- **Typo recall** (seeded fixed-seed generator covering single typos in the two main words of current names only across all 600 companies, `1,200` queries per typo type):

  | Typo type | Before | After | False positives (after) |
  |---|---:|---:|---:|
  | `delete` | 117 / 1,200 | 0 / 1,200 | 0 |
  | `insert` | 54 / 1,200 | 0 / 1,200 | 0 |
  | `double` | 54 / 1,200 | 0 / 1,200 | 0 |
  | `replace` | 54 / 1,200 | 0 / 1,200 | 0 |
  | `swap` | 0 / 1,200 | 0 / 1,200 | 0 |

- **False-positive guardrail**: capping compact-core fuzzy matching at OSA distance `1` eliminated `manohan foods` leaking into `aarohan foods` (distance `2`).
- **Fillers & spacing + typo**: added `Co`, `M/s`, and `and` to ignored fillers (also triggering `generic-only` when typed alone) and handled `Blue Peak Sofware` and `Bluepeaksoftwre`.

## Known limitations & untested areas

- **Synthetic dataset only**: 600 pure-ASCII made-up rows, all unlisted `U` CINs (`PTC`/`PLC`).
- **`india` is exact-only** (not fuzzy-stripped) because `infra` is OSA distance `2` from `india`.
- **Single-typo compact cap**: spacing difference plus 2 typos will not match.
- **No phonetic or synonym matching**: only exact, prefix, spacing, abbreviation, and OSA edit-distance matching.
- **Linear scan**: searches all 600 rows in memory (fast at this size; would need indexing for much larger datasets).
- **Query cap**: input is truncated at `120` characters.
- **Not yet tested**:
  - Real screen readers (NVDA, VoiceOver, TalkBack).

AI chat logs are in `ai-chats/`.

Built with Antigravity CLI and Claude.
