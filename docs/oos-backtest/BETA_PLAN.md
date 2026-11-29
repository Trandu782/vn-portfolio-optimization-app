# Beta Execution Plan: Out-of-Sample Backtesting (Optimize Tab)

**Target Audience:** Retail investors with CFA Level I (or lower) knowledge — keep essential finance terminology intact, interpret it in plain English, and place deeper intuition behind the existing `?` hover/focus tooltip (`InfoTip`).  
**Release Mode:** Beta (`VN100`-only universe gate, compact compute & response payloads, minimal Supabase egress).  
**Isolation Rule:** Place all new code, tests, docs, and UI components inside dedicated new folders rather than crowding existing modules; limit edits to existing files to minimal wiring/registration.

---

## 0. Governance & Scope Update (Prerequisite)

Before implementing code, update project governance docs to authorize reintroducing Out-of-Sample Backtesting under the Optimize tab (keeping the serverless constraint of `numpy`, `pandas`, `scipy`, and `pydantic` only — no `cvxpy`, `scikit-learn`, or `torch`):

- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `.clinerules/01-project-rules.md`
- `docs/CHANGELOG.md` (update as each phase lands)

---

## 1. Isolated Folder Structure & Minimal Wiring

| Layer | New Dedicated Folder | Minimal Changes to Existing Files |
| :--- | :--- | :--- |
| **Docs / Beta Spec** | `docs/oos-backtest/` (`BETA_PLAN.md`) | Governance doc updates listed in Section 0 |
| **Core Domain** | `packages/core/core/backtest/` (`__init__.py`, `interfaces.py`, `_sim.py`, `chronological_split.py`, `walk_forward.py`, `block_bootstrap.py`) | None (pure Python; no web, DB, or network imports) |
| **Core Tests** | `packages/core/tests/backtest/` (`test_sim.py`, `test_chronological_split.py`, `test_walk_forward.py`, `test_block_bootstrap.py`) | None |
| **API Routes** | `apps/api/app/api/v1/backtest/` (`__init__.py`, `routes.py`, `schemas.py`) | Include `backtest_router` in `apps/api/app/main.py`; add `"/api/v1/backtest"` to `_COMPUTE_PATHS` in `apps/api/app/security.py` |
| **API Tests** | `apps/api/tests/backtest/` (`test_backtest_endpoint.py`) | None |
| **Web Lib** | `apps/web/lib/backtest/` (`client.ts`, `glossary.ts`, `backtest.test.ts`) | Regenerate `apps/web/lib/schema.d.ts` via `make client` |
| **Web UI** | `apps/web/components/backtest/` (`BacktestSection.tsx`, `BacktestControls.tsx`, `BacktestEquityChart.tsx`, `BacktestDrawdownChart.tsx`, `BacktestComparisonTable.tsx`, `BootstrapFanChart.tsx`) | Mount `<BacktestSection ... />` in `apps/web/components/OptimizeBuilder.tsx` below `FrontierResults` |

---

## 2. Beta Scope & VN100 Guardrails

- **VN100-Only Beta Gate:**
  - On the API (`POST /api/v1/backtest`), verify all requested symbols belong to `VN100` in `v2_index_membership` (via `V2Store` / `UniverseService`). Reject non-VN100 tickers with HTTP `422` naming the excluded ticker(s) and explaining the beta scope.
  - In `apps/web/components/backtest/BacktestSection.tsx`, display a `Beta · VN100` badge (reusing `apps/web/components/ui/Badge.tsx`). If Step 1 includes non-VN100 tickers, display a clear notice listing them and a one-click helper to filter the backtest request to VN100 tickers only (or prompt the user to adjust Step 1).
- **Compute & Payload Ceilings:**
  - Respect `Settings.max_optimize_stocks` (default `30` tickers).
  - Enforce a `15.0`s compute time budget inside `walk_forward` and `block_bootstrap` (well inside Vercel's `30.0`s serverless budget).
  - Keep backtest results in local React state inside `BacktestSection` / `OptimizeBuilder` (do **not** store large equity curves in `apps/web/lib/app-store.ts`, avoiding localStorage bloat and `APP_STORAGE_SCHEMA_VERSION` churn). Mark results outdated whenever symbols, constraints, or `[start, end]` change.

---

## 3. Supabase Egress Minimization

Design the data pipeline so interactive beta testing adds near-zero extra Supabase egress:

1. **Client-to-API Reuse of Already-Built Returns Matrix (Zero Price-Table Egress Fast Path):**
   - When the user clicks **Find my portfolio** in `OptimizeBuilder`, `POST /api/v1/universe/build` already returns `universeResult.returns_matrix` (`dates`, `columns`, `data`) in browser state (~15–150 KB JSON for `<= 30` VN100 stocks over 3Y, within `MAX_REQUEST_BODY_BYTES = 512 KB` in `apps/api/app/security.py`).
   - Allow `POST /api/v1/backtest` to accept an optional `precomputed_returns` object (`dates`, `columns`, `data` validated as finite floats or `null`, bounded to `<= 30` columns and matching `[start, end]`).
   - When `precomputed_returns` is provided, the API **skips querying `v2_daily_prices` completely**. Switching between Split, Walk-Forward (Rolling/Expanding, Monthly/Quarterly), and Block Bootstrap costs **0 Supabase price-row reads**.
2. **Slim DB Fallback & Benchmark Caching:**
   - When `precomputed_returns` is omitted, load prices via `DataService.get_prices_v2_batch(..., include_volume=False)` (which hits `V2Store.get_prices_slim_batch` and the process-wide `_v2_price_cache` stamped by `data_as_of`).
   - Cache benchmark index series (`VNINDEX`, `VN30`, etc.) in a bounded process-wide in-memory cache keyed by `(index_code, start, end, data_as_of)` so repeated runs do not re-query `indices_daily`.
   - **Block Bootstrap** requires **0** benchmark queries.
3. **HTTP Caching, Rate Limiting & Compact Responses:**
   - Set `Cache-Control: public, max-age=3600, s-maxage=43200, stale-while-revalidate=86400` on `GET /api/v1/backtest/options`.
   - Add `"/api/v1/backtest"` to `_COMPUTE_PATHS` (`20` requests / `60s` per IP) in `apps/api/app/security.py`.
   - For Block Bootstrap, return only aggregated percentile bands (`p5`, `p25`, `p50`, `p75`, `p95`) and summary distribution stats — never raw 1,000-path arrays.

---

## 4. Shared Domain Rules (`packages/core/core/backtest/`)

Follow the repository's `Interface + Registry[T]` pattern (`packages/core/core/registry.py`):

- **Simulation Mechanics (`_sim.py`):**
  - **Continuous weight-level daily drift:** Track daily portfolio return $r_{p,t} = \sum_i w_{i,t}^{\text{start}} r_{i,t}$ from aligned simple returns (`adj_close`), and drift weights daily:
    $$w_{i,t}^{\text{end}} = \frac{w_{i,t}^{\text{start}}(1 + r_{i,t})}{1 + r_{p,t}}$$
  - **Vietnamese Transaction Costs:** At each rebalance date $t$, compute one-way buy turnover $T^+ = \sum_i \max(0, w_i^* - w_i^{\text{pre}})$ and sell turnover $T^- = \sum_i \max(0, w_i^{\text{pre}} - w_i^*)$. Deduct cost from portfolio equity using `UserSettings.brokerage_fee_rate` ($f_{\text{broker}}$) and `DEFAULT_MARKET_RULES.sell_tax` ($\tau_{\text{sell}} = 0.001$):
    $$\text{cost}_t = T^+ \cdot f_{\text{broker}} + T^- \cdot (f_{\text{broker}} + \tau_{\text{sell}})$$
  - **Gross & Net Outputs:** Compute both Gross and Net growth-of-100 series, drawdown series (reusing `core.risk._math.drawdown_series` / `growth_series`), CAGR, Annualized Volatility, Sharpe Ratio (using `UserSettings.risk_free_rate`, `252` trading days), Max Drawdown, Annualized Turnover, and Total Cost Drag (%).
- **Strategies & Baselines (Phase 1):**
  - Always evaluate all 3 Optimize goals side-by-side (`min_variance`, `max_sharpe`, `equal_weight`) with the user's `max_weight` and optional `max_sector_weight` constraints.
  - Include two baselines over the exact same OOS date range:
    1. **Buy-and-Hold $1/N$**: initialized to $1/N$ on day 0 of OOS, zero subsequent rebalancing.
    2. **Market Benchmark**: aligned returns of the user's selected benchmark (default `VNINDEX`).
- **Windowing & Resilience:**
  - Operate strictly within the selected Optimize `[start, end]` window.
  - **Per-window eligibility:** At each estimation window, only allocate to symbols with $\ge 60$ finite return observations in that sub-window; hold ineligible symbols at `0.0` weight.
  - **Graceful fallback:** If a single rebalance solve fails or constraints are infeasible on a sub-window, carry previous weights forward (or feasible equal weight across eligible tickers on step 0) and emit a warning.
  - Emit a clear **survivorship-bias warning** stating that universe membership/filters were evaluated once over `[start, end]`.

---

## 5. Phased Implementation Details

### Phase 1 — Chronological Split + Walk-Forward

1. **`packages/core/core/backtest/interfaces.py`:**
   - Define `BacktestMethod` protocol and `backtest_methods: Registry[BacktestMethod]`.
   - Define immutable result dataclasses (`BacktestSeries`, `BacktestMetrics`, `BacktestResult`, `BootstrapResult`).
2. **`packages/core/core/backtest/chronological_split.py` (`id="chronological_split"`):**
   - Pydantic params: `train_ratio: float = Field(default=0.70, ge=0.50, le=0.90)`.
   - Require `>= 60` train trading days and `>= 20` test trading days.
   - Estimate $\hat{\mu}, \hat{\Sigma}$ strictly on $[t_0, t_{\text{split}}]$, record **In-Sample** metrics on $[t_0, t_{\text{split}}]$, freeze $w^*$, and simulate realized OOS performance on $[t_{\text{split}}+1, T]$ alongside Buy-and-Hold $1/N$ and Benchmark.
3. **`packages/core/core/backtest/walk_forward.py` (`id="walk_forward"`):**
   - Pydantic params:
     - `window_type: Literal["rolling", "expanding"] = "rolling"`
     - `lookback_days: int = Field(default=252, ge=60, le=756)`
     - `rebalance_days: int = Field(default=63, ge=5, le=252)` (UI offers `Quarterly (63d)` default and `Monthly (21d)`)
   - Require `total_days >= lookback_days + 20`.
   - Roll/expand from $t = L$ in steps of $H$: re-solve all 3 strategies on $[t-L, t]$ (rolling) or $[0, t]$ (expanding), hold/drift over $[t+1, \min(t+H, T)]$, apply VN rebalance costs, and stitch continuous OOS curves alongside Buy-and-Hold $1/N$ and Benchmark.
4. **`apps/api/app/api/v1/backtest/`:**
   - `GET /api/v1/backtest/options`: returns registered methods, schemas, conservative defaults, and `beta_universe: "VN100"`.
   - `POST /api/v1/backtest`: validates VN100 membership, accepts `symbols`, `start`, `end`, `method_id`, `params`, `max_weight`, `max_sector_weight`, `sectors`, `benchmark`, `settings` (`UserSettings`), and optional `precomputed_returns`; returns `BacktestResponse` (mapping domain/window/VN100 errors to HTTP `422`).

### Phase 2 — Stationary Block Bootstrap

1. **`packages/core/core/backtest/block_bootstrap.py` (`id="block_bootstrap"`):**
   - Pydantic params:
     - `num_paths: int = Field(default=1000, ge=100, le=5000)`
     - `expected_block_length: int = Field(default=20, ge=2, le=126)` (mean block length $b$, geometric transition probability $p = 1 / b$)
     - `horizon_days: int | None = Field(default=252, ge=20, le=1260)` (`null` matches full window length $T$)
     - `seed: int | None = None`
   - Takes the selected Frontier point's fixed weights $w^*$ and evaluates them **paired against Equal Weight $1/N$** on the exact same 1,000 stationary block-bootstrapped multi-asset paths (uniform start index + circular wrap-around across all stocks jointly to preserve volatility clustering, fat tails, and crash correlations).
   - Vectorized NumPy evaluation returning:
     - Growth-of-100 percentile bands (`p5`, `p25`, `p50`, `p75`, `p95`) for $w^*$ and median (`p50`) for $1/N$.
     - Percentile summaries (`p5`, `p50`, `p95`) for Sharpe, CAGR, Volatility, and Max Drawdown.
     - `win_rate_vs_equal_weight` (fraction of paths where $w^*$ Sharpe $> 1/N$ Sharpe).
2. **API Extension:**
   - Extend `POST /api/v1/backtest` schema to accept `target_weights: dict[TickerSymbol, FiniteFloat]` when `method_id == "block_bootstrap"` and return `BootstrapResponse`.

---

## 6. Beginner-Friendly UI & `?` `InfoTip` Design (`apps/web/components/backtest/` & `apps/web/lib/backtest/`)

Place all labels, plain-English interpretations, takeaway sentence builders, and `?` tooltip strings in `apps/web/lib/backtest/glossary.ts`. Use `apps/web/components/InfoTip.tsx` on every section, control, and table header.

### Required UI Structure (`BacktestSection.tsx`)
1. **Header & Beta Scope Notice:**
   - Title: **Out-of-sample reality check** + `Beta · VN100` badge.
   - Subtitle: *"See how these portfolio strategies would have performed on unseen market days, after Vietnamese trading fees and sell tax."*
   - `?` InfoTip: *"Standard optimization uses the same past window to both pick weights and measure performance (in-sample), which can over-fit lucky runs. Out-of-sample tests hide future days from the optimizer."*
2. **Method Selector Tabs (Plain Label + Indispensable Term + `?` InfoTip):**
   - **Train / Test Split** *(Chronological Split)* — `?`: *"Splits your timeline in chronological order (e.g., first 70% to pick weights, last 30% to grade them). Dates are never shuffled randomly so market regimes stay realistic."*
   - **Rolling Rebalance** *(Walk-Forward)* — `?`: *"Simulates re-running the optimizer every quarter (or month) using only past data available up to that day, paying 0.15% brokerage fees and 0.1% sell tax at each rebalance."*
   - **Stress-Test Resampling** *(Stationary Block Bootstrap — Phase 2)* — `?`: *"Builds 1,000 synthetic market paths by sampling multi-week historical chunks (keeping crash streaks and stock correlations intact) to show a realistic range from 5th-percentile worst case to 95th-percentile best case."*
3. **Controls (`BacktestControls.tsx`):**
   - **Chronological Split:** `Training share (%)` (`70%` default).
   - **Walk-Forward:**
     - `History mode`: `Rolling (adapt to recent market)` vs `Expanding (use all history)` + `?` InfoTip.
     - `Lookback window (L)`: `252` trading days (~1Y) default + `?` InfoTip.
     - `Rebalance frequency (H)`: `Quarterly (63 days)` default / `Monthly (21 days)` + `?` InfoTip.
   - **Block Bootstrap (Phase 2):**
     - `Simulated paths`: `1,000` default + `?` InfoTip.
     - `Average block length (b)`: `20` trading days (~1 month) default + `?` InfoTip.
     - `Test horizon`: `252` trading days (~1Y) default + `?` InfoTip.
     - `Random seed` (optional).
   - **Action & Cost Toggle:** `"Run out-of-sample test"` button + `"After fees & tax (Net)"` / `"Before fees (Gross)"` toggle (default **Net**).
4. **Outputs:**
   - **Plain-English Takeaway Callout** (auto-generated from results, e.g. comparing Max Sharpe / Min Variance vs Buy-and-Hold $1/N$ after fees & sell tax, and highlighting In-Sample vs OOS Sharpe drop).
   - **Phase 1 Visuals:**
     - `BacktestEquityChart.tsx`: Growth-of-100 chart across OOS dates (Min Variance, Max Sharpe, Rebalanced Equal Weight, Buy-and-Hold $1/N$, Benchmark; highlighting user's Step 3 Goal).
     - `BacktestDrawdownChart.tsx`: Drawdown chart across OOS dates.
     - `BacktestComparisonTable.tsx`: Columns with plain sublabels + `?` InfoTips for **Annual Return (CAGR)**, **Volatility (Yearly Swings)**, **Sharpe Ratio (Return per Risk)**, **Max Drawdown (Worst Drop)**, **Annual Turnover**, **Cost Drag**, plus **In-Sample vs OOS Sharpe** (on Split tab).
   - **Phase 2 Visuals:**
     - `BootstrapFanChart.tsx`: Recharts 5th–95th and 25th–75th percentile bands + median path of selected $w^*$ vs median $1/N$.
     - **Confidence Interval Cards:** Median & 5th–95th CI for **OOS Sharpe**, **Annual Return**, **5th-Percentile Worst Max Drawdown**, and **Win Rate vs $1/N$**.

---

## 7. Verification Plan

1. **Unit & Integration Tests:**
   - `packages/core/tests/backtest/`:
     - Chronological split: verify zero look-ahead bias (changing test-slice returns never alters train weights), Gross vs Net fee/tax math, In-Sample vs OOS stats.
     - Walk-forward: verify rolling vs expanding slice bounds, rebalance cadence, turnover & VN cost deductions, mid-window missing-ticker eligibility ($\ge 60$ days), and solver-failure fallback.
     - Block bootstrap (Phase 2): verify fixed-seed determinism, paired $w^*$ vs $1/N$ index paths, geometric block transitions, and monotonic percentiles (`p5 <= p25 <= p50 <= p75 <= p95`).
   - `apps/api/tests/backtest/test_backtest_endpoint.py`:
     - VN100 gate (`422` on non-VN100 ticker), `precomputed_returns` zero-DB path vs slim DB fallback, short-window `422` handling, `/backtest/options` caching headers, and all 3 method responses.
   - `apps/web/lib/backtest/backtest.test.ts`: test glossary takeaway formatting and pure request/chart helpers via Node test runner.
2. **Full Repo Quality Gate (`Makefile`):**
   - `make client` (sync OpenAPI schema into `apps/web/lib/schema.d.ts`)
   - `make check` (`ruff`, `eslint`, `mypy`, `tsc`, `client-check`, `pytest`, `npm test`)
   - `make build` (Next.js production build)
