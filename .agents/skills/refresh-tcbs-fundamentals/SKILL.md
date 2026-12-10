---
name: refresh-tcbs-fundamentals
description: Refresh or backfill Vietnamese financial statements (Income Statement, Balance Sheet, Cash Flow) and financial ratios from the TCBS MCP server into Cloudflare R2 and/or Supabase.
---

# Refresh TCBS Fundamentals (Statements + Ratios)

Use this workflow when the user asks to **"refresh TCBS fundamentals"**, backfill financial statements, or catch up after a quarterly/annual Vietnamese earnings deadline.

## Prerequisites
- `tcbs` MCP server connected and available.
- Python virtualenv (`.venv\Scripts\python.exe` on Windows or `python`) with repo dependencies installed.
- R2 credentials in environment / `.env` when targeting `--target r2` (or `DATABASE_URL` when targeting `--target supabase`).

## Step 1: Plan stale / missing tickers
Run the planner against the target database to find tickers whose stored financial statements are missing or behind the latest Vietnamese filing deadline (Q1 May 15, Q2 Aug 15, Q3 Nov 15, Q4 Feb 15, Audited Annual Mar 31):

```sh
python scripts/import_tcbs_fundamentals.py --plan-stale --target r2
```

(Add `--tickers FPT VCB` or `--limit 25` to scope a run, or `--target sqlite` for local `vnopt.db`.)

Each plan item gives:
- `symbol`
- `is_bank` (`true` -> use `*ForBank` TCBS MCP tools; `false` -> use `*ForNonBank`)
- `mode`: `"backfill"` (`annual_from_year=2015`, `quarter_from_year=2018`) or `"incremental"` (`current_year - 1`)

## Step 2: Fetch TCBS MCP payloads into local cache
For each ticker in the plan:
1. Call the 6 TCBS statement tools (`yearly=1` with `fromYear=annual_from_year`, and `yearly=0` with `fromYear=quarter_from_year`):
   - If `is_bank == true`:
     - `tcinvest-getIncomeStatementForBank`
     - `tcinvest-getBalanceSheetForBank`
     - `tcinvest-getCashFlowForBank`
   - If `is_bank == false`:
     - `tcinvest-getIncomeStatementForNonBank`
     - `tcinvest-getBalanceSheetForNonBank`
     - `tcinvest-getCashFlowForNonBank`
   Save combined JSON to `data/cache/tcbs_statements/{TICKER}.json`:
   ```json
   {
     "symbol": "FPT",
     "is_bank": false,
     "fetched_at": "YYYY-MM-DD",
     "income_statement": { "annual": [...], "quarter": [...] },
     "balance_sheet": { "annual": [...], "quarter": [...] },
     "cash_flow": { "annual": [...], "quarter": [...] }
   }
   ```
2. Call the 2 TCBS ratio tools (`yearly=1` and `yearly=0`):
   - If `is_bank == true`: `tcinvest-getFinancialRatioForBank`
   - If `is_bank == false`: `tcinvest-getFinancialRatioForNonBank`
   Save combined JSON to `data/cache/tcbs_ratios/{TICKER}.json`:
   ```json
   {
     "symbol": "FPT",
     "is_bank": false,
     "annual": [...],
     "quarter": [...]
   }
   ```

## Step 3: Merge, verify, and promote safely
Run the unified importer to merge statements and ratios, recompute sector statistics, verify SQLite integrity, check R2 `manifest.json` optimistic concurrency (preventing overwrites of concurrent daily `precompute_v2.yml` runs), and promote the snapshot:

```sh
python scripts/import_tcbs_fundamentals.py --import-all --target r2
```

(Pass `--retry-on-conflict` if you want one automatic re-pull/re-merge when `manifest.json` advances mid-run. Optionally run `--target supabase` if mirroring to Supabase.)

## Step 4: Verify
Verify row counts and database health:

```sh
python scripts/verify_v2_db.py
```
