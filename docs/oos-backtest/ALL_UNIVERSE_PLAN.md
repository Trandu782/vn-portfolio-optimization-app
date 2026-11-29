# Execution Plan: Expand Out-of-Sample Backtesting to the Whole Universe

**Goal:** Remove the `VN100`-only beta restriction so users can backtest **any stock in the V2 universe** (HOSE, HNX, UPCoM) selected in Step 1 of the Optimize tab, while hardening the solver/API for thinly-traded or flat-return non-VN100 tickers and preserving minimal Supabase egress.

---

## 1. File Scope

Keep edits cleanly within the dedicated `backtest` modules, tests, and docs:

| Layer | Files to Modify |
| :--- | :--- |
| **Core Domain** | `packages/core/core/backtest/_sim.py` |
| **Core Tests** | `packages/core/tests/backtest/test_sim.py`, `test_walk_forward.py` |
| **API Layer** | `apps/api/app/api/v1/backtest/schemas.py`, `apps/api/app/api/v1/backtest/routes.py` |
| **API Tests** | `apps/api/tests/backtest/test_backtest_endpoint.py` |
| **Web Lib** | `apps/web/lib/schema.d.ts` (via `make client`), `apps/web/lib/backtest/glossary.ts`, `apps/web/lib/backtest/backtest.test.ts` |
| **Web UI** | `apps/web/components/backtest/BacktestSection.tsx` |
| **Docs** | `docs/CHANGELOG.md` (note removal of VN100 gate) |

---

## 2. Core Hardening for Non-VN100 / Thinly-Traded Stocks (`packages/core/core/backtest/_sim.py`)

When expanding beyond `VN100` to HNX/UPCoM and smaller HOSE names, sub-windows can contain stocks that were suspended or had zero matched trades (producing 60+ days of flat `0.0` returns and near-zero variance). Left unchecked, a zero-variance stock can distort `min_variance` (100% allocation to a frozen stock) or cause `scipy_slsqp` instability.

1. **Zero-Variance / Flat-Return Sub-Window Exclusion (`solve_strategy_weights` in `_sim.py`):**
   - Currently eligibility checks `finite_counts >= min_observations` (`60` finite return days).
   - Add a volatility guard per asset in the sub-window:
     - Compute sample standard deviation `col_std = np.nanstd(window_returns, axis=0, ddof=1)`.
     - Require `eligible = (finite_counts >= min_observations) & np.isfinite(col_std) & (col_std > 1e-8)`.
   - If any symbols meet `finite_counts >= min_observations` yet fail `col_std > 1e-8`, exclude them from that sub-window (`0.0` weight) and emit a clear warning naming the excluded flat/zero-variance ticker(s) (deduplicated at the `BacktestResult.warnings` level if desired, or concise per-strategy note).
   - If *no* symbols pass eligibility + variance check, retain the existing graceful fallback to `previous_weights` or `feasible_equal_weight`.

---

## 3. API Changes (`apps/api/app/api/v1/backtest/`)

### 3.1 `schemas.py`
- Update `BacktestOptionsResponse`:
  - Change `beta_universe: str = "VN100"` -> `beta_universe: str = "all"` (preserving the field name for schema continuity while signaling full-universe availability, and updating its docstring).

### 3.2 `routes.py`
1. **Replace VN100 Membership Gate with Symbol-Existence & `data_as_of` Check:**
   - Replace `_get_vn100_and_as_of()` with `_validate_known_symbols_and_as_of(service: DataService, codes: list[str]) -> tuple[dict[str, SymbolInfo], date | None]`:
     - Call `service.get_symbols_batch(codes)` (single batched query against `symbols` table).
     - Reject any requested ticker not found in `symbols_by_code` with HTTP `422`:
       `"Unknown ticker symbol(s): <missing>. Pick valid HOSE, HNX, or UPCoM stocks from the universe."`
     - Read `data_as_of` via `V2Store(session).overall_latest_price_date()` (or a lightweight read) for benchmark cache stamping.
   - Keep `len(codes) > app_settings.max_optimize_stocks` (`30`) and `15.0s` compute budget guardrails intact.
2. **Use Real Exchange Metadata in Slim DB Fallback (`_load_returns_from_db`):**
   - Pass `symbols_by_code` into `_load_returns_from_db(...)` instead of hardcoding `exchange="HOSE"` on every `SymbolSeries`.
   - Use `normalize_exchange(info.exchange) if info and info.exchange else "HOSE"` and map `suspended` / `delisted` flags consistently with `apps/api/app/api/v1/universe.py` (`_SUSPENDED_TYPES`, `_DELISTED_TYPES`).
   - Keep `include_volume=False` on `service.get_prices_v2_batch(...)` and keep `precomputed_returns` fast path unchanged so Supabase egress stays near zero.
3. **Update `/backtest/options`:**
   - Return `beta_universe="all"` and update docstrings (`"Out-of-sample backtesting across HOSE, HNX, and UPCoM stocks (up to max_stocks)."`).
4. **Regenerate OpenAPI client:**
   - Run `make client` to update `apps/web/lib/schema.d.ts`.

---

## 4. Frontend Changes (`apps/web/components/backtest/` & `apps/web/lib/backtest/`)

### 4.1 `BacktestSection.tsx` (Eliminate Extra VN100 Fetch + Gate UI)
- **Remove the mount-time `fetch("/api/v1/v2/universe?index=VN100")` `useEffect`** — this eliminates an unnecessary API/DB call on every `/optimize` page load (saving Supabase egress).
- Remove `vn100Set`, `filterToVn100`, `nonVn100Tickers`, `effectiveSymbols`, and the two VN100 warning/filter banners (`Beta scope notice` / `Testing X VN100 stock(s)`).
- Pass `symbols` directly as the active symbol list to `buildPrecomputedReturns(returnsMatrix, symbols)` and `runBacktest(...)`, and disable the Run button only when `symbols.length === 0`.

### 4.2 `glossary.ts`
- Update `BACKTEST_HEADER_COPY`:
  - `badge`: `"Beta"` (replacing `"Beta · VN100"`).
  - Keep `title`, `subtitle`, and `tip` beginner-friendly (no VN100-only restriction).
- Update `METHOD_DETAILS` examples in `glossary.ts`:
  - `chronological_split.example`: replace `"3 years of VN100 data"` with `"3 years of Vietnamese stock data (e.g., HOSE, HNX, or UPCoM)"`.
  - `block_bootstrap.example`: replace `"all your VN100 stocks"` with `"all your selected stocks"`.

### 4.3 `backtest.test.ts`
- Update test description `"extracts precomputed returns subset for VN100 symbols"` -> `"extracts precomputed returns subset for selected symbols"`.

---

## 5. Verification Plan

1. **Core Tests (`packages/core/tests/backtest/`):**
   - Add a unit test in `test_sim.py` / `test_walk_forward.py` verifying that a flat `0.0`-return (zero-variance) ticker in a sub-window is excluded (`0.0` weight) with a clear warning instead of getting 100% Min-Variance allocation or crashing SLSQP.
2. **API Tests (`apps/api/tests/backtest/test_backtest_endpoint.py`):**
   - Update `test_backtest_options_caching_and_metadata` to assert `body["beta_universe"] == "all"`.
   - Replace `test_backtest_rejects_non_vn100_ticker` with:
     - `test_backtest_allows_non_vn100_universe_tickers`: verify `"ZZZ"` (non-VN100 stock in `symbols` table with HNX/UPCoM exchange and V2 prices) succeeds (`200`) across `chronological_split`, `walk_forward`, and `block_bootstrap`.
     - `test_backtest_rejects_unknown_ticker`: verify an unknown ticker like `"NOPE"` returns `422` with `"NOPE"` in `detail`.
3. **Full Repo Gate (`Makefile`):**
   - `make client`
   - `make check` (`ruff`, `eslint`, `mypy`, `tsc`, `client-check`, `pytest`, `npm test`)
   - `make build`
