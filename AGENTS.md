# AGENTS.md

Project guide for the FileSure Company Search take-home (deadline: Fri 1 Jan, 11:59 pm IST).
Scoring dimensions: AI steering, architecture, functionality, presentation, and design.

## Product Requirements

Build a static search page (no backend) over `public/data/companies.csv` for CAs, lawyers, and business owners:

- Find companies by `name`, `old_name`, or `company_number` (CIN), including spelling mistakes.
- Show enough information on each result to tell similar/duplicate companies apart.
- Filter by `state` and `status`.
- Explain clearly when nothing matches and suggest what to try next.
- Work well on phone and laptop viewports.
- Handle empty, wrong/malformed, and very long input gracefully.

## Working Rules

- **Ask before adding a dependency** (runtime or dev).
- **Keep search logic separate from UI code and testable** (pure TypeScript modules tested with Vitest; keep DOM code thin).
- **Small commits** — one logical change per commit.
- **Never edit the CSV** (`public/data/companies.csv`). Reference hash (SHA-256): `FAD7D590EC092E0FD3C67A2CD499B39F7E7A84906CFC5357FDE6277B1A572E09`.
- **Ask before pushing** to GitHub.
- **Base path**: always load static data relative to `import.meta.env.BASE_URL` (GitHub Pages serves from `/filesure-company-search/`).
- **Windows shell note**: invoke npm as `npm.cmd` (do not change the user's PowerShell execution policy).

## Open Decision

- **Fuzzy matching approach is undecided** (hand-written matcher vs. a small library). Do not add a fuzzy-search dependency or lock in an implementation until the user chooses.

## CSV Profile Findings

Verified with `npm.cmd run profile-csv` (`scripts/profile-csv.mjs`):

### File & Structure
- 600 data rows, 61,117 bytes, UTF-8 without BOM, pure ASCII, LF line endings (601 lines, trailing newline).
- No quoted fields, no embedded commas, no column-count errors.
- Header: `company_number,name,old_name,state,incorporated,status,paid_up_capital_inr`.
- No leading/trailing whitespace or double spaces in any column.

### Blanks
- `old_name`: **510 blank** (85%), **90 present** (15%).
- All other 6 columns: **0 blanks**.

### Duplicates & Near-Identical Names (Key Design Implications)
- **`company_number` (CIN)**: 0 duplicates (unique key).
- **Exact `name` duplicates**: **132 groups covering 308 of 600 rows (51.3%)**; 424 unique exact names; up to 5 companies share the exact same name (e.g., `Manthan Logistics Private Limited`, `Kaveriya Trading Private Limited`, `Devgiri Chemicals Private Limited`, `Vasundhra Chemicals Private Limited`).
- **Normalized `name` duplicates** (stripping punctuation/case): **138 groups** — 6 extra collisions come from `India` vs `(India)`.
- **Core `name` duplicates** (stripping `India`, `(India)`, `Private Limited`, `Limited`): **177 groups** across **260 unique core names**, up to 7 companies per core name (e.g., `manthan logistics`, `yashodeep agro`).
- **Same `name` + same `state`**: **28 groups**.
- **Same `name` + same `state` + same `status`**: **8 pairs** (e.g., two `Manthan Logistics Private Limited` that are both `Telangana` and `Active`). Showing only name, state, and status is **not** enough — results must also show `company_number` (CIN), `incorporated` date, `paid_up_capital_inr` (and `old_name` when present).
- **Legal suffix / `India` variations**:
  - `name` suffixes: `Private Limited` (506), `Limited` (94).
  - `India` token: 191 rows contain ` India `; 20 rows contain `(India)` (parentheses are the only punctuation in `name`).
  - Length: 20–45 chars (median 34). No digits in `name` or `old_name`.
- **Name pool & near-identical words**:
  - Synthetic pool of **25 first words × 12 sector words** (`Chemicals`, `Steels`, `Textiles`, `Agro`, `Healthcare`, `Trading`, `Packaging`, `Electricals`, `Infra`, `Foods`, `Software`, `Logistics`).
  - Near-identical distinct first words (edit distance <= 2): **0**.
  - Near-identical distinct core names (edit distance <= 3): **8 pairs**, all `Aarohan <sector>` vs `Manthan <sector>` at edit distance **3** — watch out for false positives with overly loose fuzzy thresholds.

### `old_name` Behavior
- 90 rows populated; suffixes are `Private Limited` (42), `Pvt Ltd` (35), `Limited` (13). Notice `Pvt Ltd` appears only in `old_name`, never in `name` — abbreviation normalization helps both `name` and `old_name` searches.
- **30 `old_name` values** match some current company's `name` exactly; **77 of 90** match some current company's core name (e.g., searching `Harbourly Electricals Private Limited` or `Lotusfield Healthcare Pvt Ltd` should surface both current matches and former-name matches, clearly labeled).
- **4 exact duplicate `old_name` values** (8 core-duplicate groups), e.g., `Lotusfield Healthcare Pvt Ltd` belongs to two different companies (`Tarangini Foods Private Limited` in Rajasthan/Active and `Udayan Packaging Private Limited` in Gujarat/Under Liquidation).
- Only **1 row** keeps the same first word after renaming (`Nilgirica Electricals Private Limited` ← `Nilgirica Foods Private Limited`); the other 89 changed completely.

### Column Value Distributions & Oddities
- **`company_number` (CIN)**: all 600 match `^U\d{5}[A-Z]{2}\d{4}(PTC|PLC)\d{6}$`.
  - All `U` (unlisted; zero `L`). `PTC`: 506, `PLC`: 94 (0 mismatches with `Private Limited` / `Limited`).
  - State code matches `state` 600/600; year matches `incorporated` year 600/600.
  - Serial suffix increments strictly by `137` every row (starting at `100000`).
- **`state`** (10 values, clean): Uttar Pradesh (70), Delhi (70), Gujarat (67), Rajasthan (65), Karnataka (62), Maharashtra (60), West Bengal (57), Tamil Nadu (52), Kerala (52), Telangana (45).
- **`status`** (4 values, clean): Active (339), Amalgamated (91), Strike Off (85), Under Liquidation (85).
- **`incorporated`**: valid ISO `YYYY-MM-DD`, range `1985-01-05` to `2024-12-17`, no invalid or future dates.
- **`paid_up_capital_inr`**: all positive integers, **all 600 are exact multiples of 100,000** (₹1 lakh). Min `200,000` (₹2 L), median `23,300,000` (₹2.33 Cr), max `49,900,000` (₹4.99 Cr).
