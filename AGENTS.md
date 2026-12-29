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

## Search Decision & Spec

- **Matcher decision**: **hand-written TypeScript matcher**, **zero runtime dependencies**, so every match and ranking step is explicit and explainable in the UI.
- **Keep search pure**: all parsing, normalization, matching, ranking, filtering, and match-explanation logic lives under `src/search/` (and `src/data/`), tested with Vitest and free of DOM calls.

### 1. Input Handling
- Trim leading/trailing whitespace and collapse internal runs of whitespace.
- Enforce a generous maximum query length (`120` chars; truncate cleanly and flag truncation without freezing).
- Empty query: show all companies matching the active `state` and `status` filters (browse view) — never treat blank input as an error.
- Punctuation-only / non-alphanumeric query (e.g., `!!!`, `---`): return 0 matches and explain clearly that no searchable letters or digits were entered, with example queries.
- Suffix/generic-only query (only legal suffix words like `Private`, `Limited`, `Pvt`, `Ltd`, their common typos, or `India` — e.g., `Private Limited`, `Pvt Ltd`, `India`, `Privte Limted`): return **0 matches** (`generic-only` mode), never matching all companies; explain that those words alone are too broad and ask for a company name or CIN.
- Filters (`state`, `status`) compose with AND logic against query matches. If the query matches companies that are hidden by active filters, report how many were filtered out and offer to clear filters.

### 2. Normalization, Abbreviations & Suffix Typos
- Case-insensitive comparison.
- Strip punctuation (`(`, `)`, `.`, `,`, `-`, `/`) and collapse spaces — so `Parvatiya Trading (India)` and `Parvatiya Trading India` normalize identically.
- Recognize legal suffix tokens (including common abbreviations and typos) across both `name` and `old_name`:
  - Canonical forms: `pvt` / `prvt` → `private`, `ltd` / `lmtd` → `limited`.
  - Also treat a token as a suffix word if it is within OSA (optimal string alignment) distance **≤ 1** of `private` or `limited` (e.g., `Privte`, `Limted`), or is **1 adjacent swap** of `pvt` or `ltd` (e.g., `Ptv`, `Ldt`).
  - Treat `india` as a generic location token (exact match only — **not** fuzzy-stripped, since `infra` is only OSA distance 2 from `india`).
- Compute three forms per name:
  - **normalized full name** (punctuation stripped, canonical suffix aliases expanded)
  - **core name** (suffix/generic tokens and `india` removed)
  - **compact core name** (core name with all spaces removed, so `Blue Peak Software` and `Bluepeakinfra` match `Bluepeak Software` and `Bluepeak Infra`)
- Verified on `public/data/companies.csv`: **0** of the 37 non-stop words collide with the suffix/typo rules (`infra` vs `india` is OSA distance 2), **0** distinct core names collide when spaces are removed, and **0** pairs of the 42 unique words are 1 adjacent swap apart.

### 3. Query Mode Detection
- **CIN-like query**: matches `^U\d{5}[A-Z]{2}\d{4}(PTC|PLC)\d{6}$` (after uppercasing and stripping spaces/hyphens), or looks like a near-CIN (starts with `U` or `L` and has ≥ 10 alphanumeric chars).
  1. Exact match on `company_number` → return that single company, labeled `Exact CIN match`.
  2. No exact match → compute OSA edit distance against all CINs. Keep only candidates within distance **≤ 2**, and **keep only those at the smallest distance found** (e.g., if a distance-1 match exists, omit distance-2 candidates). Cap the returned list at **5** (`MAX_NEAR_CIN_RESULTS = 5`, sorted by `company_number`), recording `totalNearMatches` / `truncated` when more tie at that distance. Return them **clearly labeled as NOT an exact match** (e.g., `Closest CIN (not an exact match — 1 character differs)`), showing which character(s) differ.
  3. Beyond distance 2 → return zero matches with a clear message explaining the expected CIN format and offering name search.
- **Name / `old_name` / partial query** (default):
  - Match against both `name` and `old_name` (when present) using tiered, explainable rules (highest tier wins per company; show a short reason label on each card):
    1. **Exact name match** (full normalized `name` equals normalized query, after abbreviation expansion)
    2. **Core name match** (core `name` equals core query — handles `India` / `(India)` / `Private Limited` / `Limited` / `Pvt Ltd` and misspelt suffixes like `Privte Limted`)
    3. **Compact spacing match** (compact core of `name` equals compact core of query — handles extra or missing spaces like `Blue Peak Software` and `Bluepeakinfra`)
    4. **Former name match** (exact, core, or compact match on `old_name`, clearly labeled e.g. `Formerly: Lotusfield Healthcare Pvt Ltd`)
    5. **Token / prefix match** (all non-suffix query tokens match `name` or `old_name` tokens by exact or prefix, or query's compact core is a prefix of the company's compact core when length ≥ 4, e.g., `Manthan`, `Harbourly Elec`, `Blue Peak`)
    6. **Fuzzy match** (OSA Damerau-Levenshtein on core tokens when no exact/core/prefix hit covers that token):
       - **Distance limit depends on `Math.min(typedWord.length, storedWord.length)`** (the shorter of the typed word and the stored word), preventing both short-query noise and loose drift against short words:
         - length **≤ 4**: exact (`0`) or **1 adjacent swap only** (no substitutions, insertions, or deletions — e.g., `Argo` ↔ `Agro` passes; adds **0** false positives across all 42 words in this CSV)
         - length **5–8**: max OSA distance **1**
         - length **≥ 9**: max OSA distance **2**
       - *Guardrail*: never let `Aarohan` match `Manthan` (`min = 7`, limit `1`, actual distance **`3`**; all 8 near-identical core-name pairs in this CSV are `Aarohan <sector>` vs `Manthan <sector>`).
       - Label every fuzzy hit explicitly (e.g., `Close match for "Yashodep" → Yashodeep`).
  - Partial numeric/CIN-fragment query (e.g., `100685`): allow substring match on `company_number` if length ≥ 4 and labeled `CIN contains "100685"`.
  - Within the `core-name` tier, when the query includes a legal suffix (`Private Limited` / `Pvt Ltd` vs `Limited` / `Ltd`, including misspelt forms), rank companies whose legal suffix matches the typed one first.
  - Ties within the same tier (and suffix preference for `core-name`) sort deterministically (`name`, then `state`, then `company_number`).

### 4. Disambiguation on Every Result Card
Because 8 pairs share the exact same `name` + `state` + `status`, every result card must display:
- `name`
- `company_number` (CIN)
- `state`
- `status`
- `incorporated` date
- `paid_up_capital_inr` (formatted in Indian units, e.g., `₹4.29 Cr` / `₹6.00 L`)
- `old_name` whenever present (highlighted when it matched)
- Short **match reason** label (e.g., `Exact name`, `Matches ignoring legal suffix / India`, `Former name`, `Spelling match`, `Closest CIN — not an exact match`)

### 5. Example Queries & Expected Results (Test Cases)

Verified against `public/data/companies.csv`:

| # | Query | Filters | Expected results | Expected label / behavior |
|---|---|---|---|---|
| 1 | `U16488TG1997PTC100685` | — | **1 row**: `U16488TG1997PTC100685` (`Manthan Logistics Private Limited`, Telangana, Active) | `Exact CIN match` |
| 2 | `u16488tg-1997-ptc-100685` | — | **1 row**: `U16488TG1997PTC100685` | Normalized case/hyphens → `Exact CIN match` |
| 3 | `U16488TG1997PTC100686` | — | **1 row**: `U16488TG1997PTC100685` (`Manthan Logistics Private Limited`) | **Clearly labelled NOT an exact match** (1 digit differs: `6` vs `5`) |
| 4 | `U00000XX0000PTC000000` | — | **0 rows** | No exact or close CIN; explain CIN format and suggest searching by name |
| 5 | `100685` | — | **1 row**: `U16488TG1997PTC100685` | `CIN contains "100685"` |
| 6 | `Lotusfield Healthcare Pvt Ltd` | — | **3 rows**: `U90022DL2017PTC126578` (`Lotusfield Healthcare Private Limited`, Delhi, Strike Off) **first**, then `U95186RJ1992PTC115207` (`Tarangini Foods Private Limited`, Rajasthan, Active) and `U60065GJ2012PTC149868` (`Udayan Packaging Private Limited`, Gujarat, Under Liquidation) | `Pvt Ltd` expands to `Private Limited`; current match ranked above the 2 `Former name` matches |
| 7 | `Harbourly Electricals Private Limited` | — | **7 rows**: 4 current (`U78609RJ2019PTC145210` exact first, then `U35672MH2006PTC114659`, `U53661WB1995PLC121783`, `U51316GJ2005PLC151786`) + 3 former-name (`U16488TG1997PTC100685`, `U80635KL2019PTC169733` via `Pvt Ltd`, `U24342WB1990PLC180556` via `Limited`) | Current matches ranked above former-name matches; each labeled |
| 8 | `Parvatiya Trading India` | — | **5 rows**: `U77625KA1992PTC100548`, `U42326GJ1987PTC107946`, `U32060KA1993PTC130414`, `U77445KL2011PTC134935`, and `U89253WB2024PTC177131` (`Parvatiya Trading (India) Private Limited`) | `(India)` normalized cleanly so all 5 appear |
| 9 | `Manthan Logistics Private Limited` | `state=Telangana`, `status=Active` | **2 rows**: `U16488TG1997PTC100685` (1997-10-23, `₹4.29 Cr`, old name `Harbourly Electricals Private Limited`) and `U98736TG2000PTC157129` (2000-12-05, `₹3.28 Cr`, old name `Harbourly Trading Pvt Ltd`) | Both indistinguishable by name+state+status alone; card details separate them clearly |
| 10 | `Aarohan Agro` | — | **3 rows**: `U62177TG1996PTC124660`, `U84883GJ2013PLC125071`, `U67246MH2007PTC135483` — **0** `Manthan Agro` rows | Guardrail prevents edit-distance-3 false positives |
| 11 | `Yashodep Agro` | — | **7 rows**: all 7 `Yashodeep Agro` companies (`U80156RJ2000PTC102055`, `U43645GJ2005PLC112878`, `U58233WB1995PTC123153`, `U20269DL1985PTC126715`, `U54185TN2012PLC152745`, `U49764DL2015PTC170829`, `U88446RJ1997PTC180419`) | Fuzzy match (distance 1 on 9-letter token); labeled as spelling match |
| 12 | `Kaveriya Trding` | — | **6 rows**: all 6 `Kaveriya Trading` companies | Fuzzy match (distance 1 on 7-letter token); labeled as spelling match |
| 13 | `Sahydriya Healthcare` | — | **3 rows**: `U17981RJ2009PTC100822`, `U29020RJ1998PTC111234`, `U77904TG2017PTC148772` | Fuzzy match (distance 1 on 10-letter token) |
| 14 | `Nilgirica Foods Private Limited` | — | **3 rows**: 2 current (`U84331KA1987PTC148498` exact, `U85618WB2013PLC102466` core) + 1 former-name (`U89543RJ2020PTC122468`, `Nilgirica Electricals Private Limited`) | Only renamed row sharing first word with its old name |
| 15 | `Lotusfield Healthcare` | `state=Karnataka` | **0 rows** | Explains 3 matches exist in other states and offers to clear the state filter |
| 16 | `Zylophone Motors` | — | **0 rows** | Clear no-match explanation + suggestions (check spelling, try fewer words, search by CIN) |
| 17 | `""` / `"   "` / `"!!!"` / 500-char string | — | Browse view for empty; helpful message for punctuation-only; graceful truncation/no-match for very long input | Never crashes or freezes |
| 18 | `Aarohan Argo` | — | **3 rows**: `U62177TG1996PTC124660`, `U84883GJ2013PLC125071`, `U67246MH2007PTC135483` (**0** `Manthan Agro`, 0 unrelated words) | 1 adjacent swap allowed on length ≤ 4 (`Argo` → `Agro`); labeled as spelling match |
| 19 | `Yashodeep Agro Privte Limted` | — | **7 rows**: all 7 `Yashodeep Agro` companies | Misspelt suffixes ignored (`Privte`, `Limted`) so match is not blocked |
| 20 | `Blue Peak Software` | — | **4 rows**: `U33447KL1989PTC101507`, `U50097TN2012PTC108357`, `U26831RJ2022PTC126441`, `U67635DL2004PTC157677` | Extra space normalized via compact core matching |
| 21 | `Bluepeakinfra` | — | **3 rows**: `U26441RJ1988PLC100137`, `U20298TN2003PTC150690`, `U86225WB2009PTC173706` | Missing space normalized via compact core matching |
| 22 | `Private Limited` / `Pvt Ltd` / `India` / `Privte Limted` | — | **0 rows** | `generic-only` mode: explains words are too generic on their own |
| 23 | Near-miss CIN fixture (1 hit at d=1, 6 hits at d=2; and 8 tied hits at d=1) | — | Only the **smallest-distance** hit(s), capped at **5** (`truncated: true`, `totalNearMatches: 8`) | Never mixes d=2 when d=1 exists; capped deterministically |
| 24 | `Harbourly Electricals India Limited` | — | **7 rows**: `U53661WB1995PLC121783` (exact) first, then `U51316GJ2005PLC151786` (`Limited` suffix matches typed), then `U35672MH2006PTC114659` and `U78609RJ2019PTC145210` (`Private Limited`), then the 3 former-name rows | Reverse suffix-preference check for case 7 |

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
