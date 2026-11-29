# Execution Plan: Show Portfolios Used Across All 3 OOS Backtest Methods

**Goal:** Display the exact portfolio weights used during out-of-sample backtesting for **Chronological Split**, **Walk-Forward**, and **Stationary Block Bootstrap** inside the existing isolated `backtest` folders.  
**Egress Impact:** **Zero** extra Supabase reads — all weights are already computed in memory during `POST /api/v1/backtest` (or echoed from the bootstrap request).  
**UI Mode:** Read-only inspection inside `BacktestSection` (`FrontierResults` remains the single place to click *"Use this portfolio"* with integer VND lot rounding, avoiding accidental adoption of stale train-slice weights).

---

## 1. Isolated File Scope

Keep all new code in the existing dedicated `backtest` folders:

| Layer | Files to Modify / Create |
| :--- | :--- |
| **Core Domain** | `packages/core/core/backtest/interfaces.py`, `_sim.py`, `chronological_split.py`, `walk_forward.py`, `block_bootstrap.py` |
| **Core Tests** | `packages/core/tests/backtest/test_sim.py`, `test_chronological_split.py`, `test_walk_forward.py`, `test_block_bootstrap.py` |
| **API Layer** | `apps/api/app/api/v1/backtest/schemas.py`, `routes.py` |
| **API Tests** | `apps/api/tests/backtest/test_backtest_endpoint.py` |
| **Web Client & Helpers** | `apps/web/lib/schema.d.ts` (via `make client`), `apps/web/lib/backtest/glossary.ts`, `helpers.ts`, `backtest.test.ts` |
| **Web UI** | `apps/web/components/backtest/BacktestPortfoliosCard.tsx` *(new)*, `BacktestSection.tsx` (mount card) |

---

## 2. Core Domain Changes (`packages/core/core/backtest/`)

### 2.1 Result Dataclasses (`interfaces.py`)
- Add:
  ```python
  @dataclass(frozen=True)
  class WeightSnapshot:
      """Target portfolio weights applied on one rebalance date."""
      date: date
      weights: Mapping[str, float]
  ```
- Extend `BacktestSeries` with backward-compatible defaults:
  - `weight_snapshots: tuple[WeightSnapshot, ...] = ()`
  - `average_weights: Mapping[str, float] = field(default_factory=dict)`
- Extend `BootstrapResult` with:
  - `symbols: tuple[str, ...] = ()`
  - `target_weights: Mapping[str, float] = field(default_factory=dict)`
  - `equal_weights: Mapping[str, float] = field(default_factory=dict)`

### 2.2 Weight Cleaning & Aggregation (`_sim.py`)
- Add `weights_dict(symbols: Sequence[str], vector: Vector, *, dust_threshold: float = 1e-6) -> dict[str, float]`:
  - Zero out solver dust below `dust_threshold` (`abs(w) < 1e-6 -> 0.0`) so `"Hide 0% tickers"` in the UI works cleanly, renormalize positive entries to sum to `1.0`, and return `{symbol: float(w)}`.
- Add `compute_average_weights(symbols: Sequence[str], snapshots: Sequence[WeightSnapshot]) -> dict[str, float]`:
  - Compute the simple mean target weight across all `snapshots` per symbol (or `{}` when `snapshots` is empty).
- Update `simulate_oos_portfolio(...)` to accept `symbols: Sequence[str] | None = None`:
  - When `symbols` is provided, convert each `RebalanceEvent` (`ev.day_index`, `ev.weights`) into a `WeightSnapshot(date=oos_dates[ev.day_index], weights=weights_dict(symbols, ev.weights))` and compute `average_weights`.

### 2.3 Wire Snapshots in All 3 Methods
- **`chronological_split.py`:** Pass `symbols=clean_symbols` to `simulate_oos_portfolio` for all 3 `STRATEGY_GOALS` (`min_variance`, `max_sharpe`, `equal_weight`) and `buy_and_hold_equal`. Each strategy gets 1 frozen `WeightSnapshot` dated `oos_dates[0]` (equal to `average_weights`).
- **`walk_forward.py`:** Pass `symbols=clean_symbols` to `simulate_oos_portfolio` for all 3 `STRATEGY_GOALS` and `buy_and_hold_equal`. Each strategy gets one `WeightSnapshot` per `rebalance_dates` step plus `average_weights` across all rebalances.
- **`block_bootstrap.py`:** In `run_block_bootstrap(...)`, attach `symbols=clean_symbols`, `target_weights=weights_dict(clean_symbols, w_star)`, and `equal_weights=weights_dict(clean_symbols, w_eq)` to `BootstrapResult`.

---

## 3. API Schema & Route Mapping (`apps/api/app/api/v1/backtest/`)

### 3.1 Schemas (`schemas.py`)
- Add `WeightSnapshotResponse`:
  - `date: str`
  - `weights: dict[str, float]`
- Extend `BacktestSeriesResponse`:
  - `weight_snapshots: list[WeightSnapshotResponse] = Field(default_factory=list)`
  - `average_weights: dict[str, float] = Field(default_factory=dict)`
- Extend `BootstrapResponse`:
  - `symbols: list[str] = Field(default_factory=list)`
  - `target_weights: dict[str, float] = Field(default_factory=dict)`
  - `equal_weights: dict[str, float] = Field(default_factory=dict)`

### 3.2 Route Mapping (`routes.py`)
- In `_map_series(s: BacktestSeries)`: map `weight_snapshots` (`date=snap.date.isoformat()`, `weights=dict(snap.weights)`) and `average_weights=dict(s.average_weights)`.
- In `run_backtest_endpoint` for `block_bootstrap`: pass `symbols=list(boot.symbols)`, `target_weights=dict(boot.target_weights)`, and `equal_weights=dict(boot.equal_weights)` on `BootstrapResponse`.
- Run `make client` to regenerate `apps/web/lib/schema.d.ts`.

---

## 4. Web Helpers & Beginner-Friendly Copy (`apps/web/lib/backtest/`)

### 4.1 `glossary.ts`
Add plain-English labels and `?` `InfoTip` explanations for the new section:
- Card title: **Portfolios tested in this backtest** (`?`: *"Shows the exact stock weights the optimizer chose for each strategy. Read-only for comparison; use 'Find my portfolio' above to apply a live portfolio with share rounding."*)
- Method-specific subtitles:
  - `chronological_split`: *"Frozen weights fitted once on the training period and held untouched across the unseen test window."*
  - `walk_forward`: *"Weights updated at each rebalance date. Compare how often Max Sharpe swings vs. Min Variance."*
  - `block_bootstrap`: *"The fixed Frontier mix (w*) tested side-by-side against Equal Weight (1/N) across all simulated paths."*
- Tooltips for `Snapshot selector`, `Weight timeline chart`, `Hide 0% tickers`, and `Sector breakdown`.

### 4.2 Pure Helpers (`helpers.ts`)
1. `buildPortfolioWeightRows(...)`:
   - Inputs: `columns` (`{ id, label, weights }[]`), `sortByColumnId`, `sectors`, `hideZero`.
   - Returns `{ rows, activeCount, hiddenZeroCount }` where each row has `symbol`, `sector` (`sectors?.[symbol] ?? "Unknown"`), and `weights: Record<string, number>`.
   - Sorts descending by `sortByColumnId` weight (tie-breaker: ticker alphabetically).
   - When `hideZero` is `true`, filters out tickers where every displayed column is `< 1e-6`.
2. `buildSectorAllocationRows(weights, sectors)`:
   - Aggregates weights by sector (`Unknown` fallback), sorted descending.
3. `buildWeightTimelineData(series, maxTopSymbols = 7)`:
   - For Walk-Forward's `weight_snapshots`, builds Recharts rows `{ date, [symbol]: pct, Other?: pct }`: picks the top `maxTopSymbols` tickers by average weight across snapshots and groups any remaining active tickers into `"Other"` so stacked bars/areas remain readable.

---

## 5. Frontend UI (`apps/web/components/backtest/BacktestPortfoliosCard.tsx`)

Mount `<BacktestPortfoliosCard result={result} goalId={goalId} sectors={sectors} />` inside `BacktestSection.tsx` right below `BacktestComparisonTable` (for `kind === "backtest"`) and below `BootstrapFanChart` (for `kind === "bootstrap"`).

### Layout & Behavior Across All 3 Methods
1. **Header & Controls:**
   - Title + `?` `InfoTip` + method-specific subtitle.
   - **`Hide 0% tickers` toggle ON by default**, displaying count chip (e.g., `Showing 9 active stocks · 11 at 0%` with a click toggle to show/hide 0% rows).
2. **Walk-Forward Controls (only when `method_id === "walk_forward"`):**
   - **Rebalance Snapshot Selector** dropdown:
     - Default: `Latest rebalance (<last_rebalance_date>)`
     - `Average across <N> rebalances`
     - Every individual rebalance date (`YYYY-MM-DD`) in chronological/reverse order.
   - **Stacked Weight-Over-Time Chart** (100% stacked `BarChart` or `AreaChart` via Recharts using `buildWeightTimelineData`):
     - Strategy pill switcher (`Min Variance` | `Max Sharpe` | `Equal Weight (1/N)`), **defaulting to `goalId`** (`Your Goal`).
     - Tooltip shows date + each ticker's weight %.
3. **Side-by-Side Weights Table:**
   - **Chronological Split & Walk-Forward:** Columns `Ticker | Sector | Min Variance | Max Sharpe | Equal Weight (1/N)` (highlighting `goalId` column header with `Your Goal` `Badge`).
   - **Stationary Block Bootstrap:** Columns `Ticker | Sector | Selected Mix (w*) | Equal Weight (1/N)`.
   - Values formatted as percentages (`font-mono tabular-nums`, e.g., `18.4%`, or `—` / `0.0%` for zero).
4. **Compact Sector Breakdown:**
   - Horizontal percentage bars below the table summarizing sector weights for the focused strategy (`goalId` in Split/Walk-Forward for the selected snapshot/average, or `Selected Mix (w*)` in Bootstrap).

---

## 6. Verification Plan

1. **Core Tests (`packages/core/tests/backtest/`):**
   - `test_chronological_split.py`: assert each strategy has 1 `WeightSnapshot` at `oos_dates[0]`, weights sum to `1.0` (within `1e-6`), and `average_weights` matches that snapshot.
   - `test_walk_forward.py`: assert `len(weight_snapshots) == len(rebalance_dates)`, dates match `rebalance_dates`, and `average_weights` equals the mean across snapshots.
   - `test_block_bootstrap.py`: assert `BootstrapResult.target_weights` and `equal_weights` are normalized to `1.0` and match `symbols`.
2. **API Tests (`apps/api/tests/backtest/test_backtest_endpoint.py`):**
   - Assert `weight_snapshots` and `average_weights` appear in `BacktestResponse` for `chronological_split` and `walk_forward`.
   - Assert `symbols`, `target_weights`, and `equal_weights` appear in `BootstrapResponse`.
3. **Web Tests (`apps/web/lib/backtest/backtest.test.ts`):**
   - Test `buildPortfolioWeightRows` (descending sort, `hideZero: true` vs `false`, `activeCount` / `hiddenZeroCount`), `buildSectorAllocationRows`, and `buildWeightTimelineData` (`Other` bucket when `> 7` active tickers).
4. **Full Repo Gate (`Makefile`):**
   - `make client`
   - `make check` (`ruff`, `eslint`, `mypy`, `tsc`, `client-check`, `pytest`, `npm test`)
   - `make build`
