# Execution Plan: Expandable "Detail" Explanation Dropdown for OOS Backtest Methods

**Scope:** Frontend-only enhancement inside the existing isolated `backtest` folders (`apps/web/lib/backtest/` and `apps/web/components/backtest/`). Zero backend, API, or Supabase changes required.  
**Target Audience:** Retail investors with CFA Level I (or lower) knowledge — keep essential finance terms, explain them in everyday language, and provide concrete non-finance examples.

---

## 1. Design Decisions & Behavior

1. **Placement:** Add a single `"Detail"` dropdown toggle button right below the 3 method selector cards in `apps/web/components/backtest/BacktestSection.tsx` (matching the existing `ChevronDownIcon` / `ChevronUpIcon` toggle style used by `"Advanced settings"` in `apps/web/components/OptimizeBuilder.tsx`).
2. **Initial & Tab-Switch State:**
   - **Collapsed by default** on page load (`showMethodDetail = false`) so the control area remains compact.
   - When expanded, **keep it open as the user switches between the 3 method tabs** (`chronological_split`, `walk_forward`, `block_bootstrap`), dynamically updating the displayed explanation to match the currently selected method.
3. **Relationship to Existing `?` `InfoTip`s:**
   - Keep the existing `?` `InfoTip` icons on each method tab card as short 1-sentence hover summaries.
   - Put the full structured beginner guide (**Purpose**, **When & how to use**, and **Simple example**) inside the expandable `"Detail"` panel.

---

## 2. Files to Create / Update

Keep all changes inside the dedicated `backtest` folders (plus `docs/CHANGELOG.md` if tracking UI updates):

| File | Change |
| :--- | :--- |
| `apps/web/lib/backtest/glossary.ts` | Add `MethodDetailContent` type and `METHOD_DETAILS` record covering `chronological_split`, `walk_forward`, and `block_bootstrap` (`purpose`, `usage`, `example`, `tip` / `watchOut`). |
| `apps/web/components/backtest/MethodDetailDropdown.tsx` *(new)* | Dedicated collapsible `"Detail"` button + expanded 3-part card (`Purpose`, `How to use`, `Simple example`) using `ChevronDownIcon` / `ChevronUpIcon` from `@/components/ui/Icons` and accessible `aria-expanded` / `aria-controls` attributes. |
| `apps/web/components/backtest/BacktestSection.tsx` | Add `showMethodDetail` state (default `false`) and mount `<MethodDetailDropdown methodId={methodId} open={showMethodDetail} onToggle={() => setShowMethodDetail((prev) => !prev)} />` directly below the 3 method tab buttons (above `<BacktestControls />`). |
| `apps/web/lib/backtest/backtest.test.ts` | Add unit test verifying `METHOD_DETAILS` provides non-empty `purpose`, `usage`, and `example` for every entry in `METHOD_TABS`. |

---

## 3. Exact Copy & Content Structure (`glossary.ts`)

Add a strongly typed record keyed by `BacktestMethodId`:

```ts
export interface MethodDetailContent {
  title: string;
  purpose: string;
  usage: string;
  example: string;
}
```

### Method 1: `chronological_split` — Train / Test Split *(Chronological Split)*
- **Title:** `Train / Test Split (Chronological Split)`
- **Purpose:** Checks whether your portfolio mix only looked good because the optimizer memorized one lucky historical period (look-ahead bias & overfitting). By hiding the newest market days from the optimizer, it shows whether yesterday's "best" weights still work tomorrow.
- **How to use:** Keep the default **70% / 30%** split for a quick first sanity check on a 2–5 year window. Compare **In-Sample Sharpe** vs **OOS Sharpe** in the results table: a large drop means the optimizer chased past winners that did not repeat. *Note:* Because it only tests one final stretch of time, results still depend on whether those last few months were a bull run or a downturn.
- **Simple example:** Think of studying with a **practice exam vs. a real final exam**. Suppose you have 3 years of VN100 data (2023–2025). The optimizer studies only **2023–mid 2024 (first 70%)** to pick stock weights (e.g., 25% FPT, 20% VCB...), then locks those weights and grades how that exact portfolio performed during **mid 2024–2025 (last 30%)** without peeking ahead.

### Method 2: `walk_forward` — Rolling Rebalance *(Walk-Forward)*
- **Title:** `Rolling Rebalance (Walk-Forward)`
- **Purpose:** Tests how the strategy performs if you actually followed this tool in real life—updating your portfolio every few months and paying Vietnamese brokerage fees (`0.15%`) and sell tax (`0.1%`). It fixes the single-period luck problem of Train/Test Split and exposes hidden **turnover** (excessive buying and selling that eats into returns).
- **How to use:** Start with **Rolling** mode, **252-day lookback** (~1 year), and **Quarterly (63-day)** rebalancing to avoid high trading fees. Switch to **Expanding** mode if you want the optimizer to keep all older history instead of dropping old years, or **Monthly (21-day)** to see how faster trading hurts net returns after fees & tax. Look closely at whether your chosen strategy beats **Buy & Hold (1/N)** *after fees*.
- **Simple example:** Think of **adjusting your household budget every 3 months** based on recent prices. On April 1, you look back at the past 1 year (252 trading days), pick the best weights, and hold them for 3 months (63 trading days). On July 1, you look at the newest 1 year of data, update your weights, pay fees/tax on the shares you actually buy or sell, and repeat across the whole timeline until today.

### Method 3: `block_bootstrap` — Stress-Test Resampling *(Stationary Block Bootstrap)*
- **Title:** `Stress-Test Resampling (Stationary Block Bootstrap)`
- **Purpose:** History only happened one way. Instead of assuming stock returns follow a neat textbook bell curve, this test builds **1,000 alternative market timelines** from real Vietnamese market chunks—keeping real-world crash streaks and moments when all stocks fall together—so you can see your **median expectation** and **5th-percentile worst-case risk**.
- **How to use:** First click **Find my portfolio** and pick a mix on the Efficient Frontier slider (or a Goal). Then run this test with **1,000 paths** and the default **20-day average block length** (~1 trading month). Check the **5th-percentile worst Max Drawdown** (to see if you could stomach a bad year) and **Win rate vs 1/N** (how often your mix beats a simple equal split).
- **Simple example:** Think of **shuffling weather weeks instead of individual random days**. If you shuffle single days at random, a 2-week typhoon vanishes into sunny days. Instead, this test grabs random multi-week historical blocks (averaging 20 days long) across all your VN100 stocks at the same time—so if stocks crashed together during a bad month, that realistic stress stays intact—and stitches 1,000 synthetic 1-year futures to test your selected portfolio.

---

## 4. Component Implementation (`MethodDetailDropdown.tsx`)

- Render a clean toggle button styled consistently with `OptimizeBuilder.tsx` (`"Advanced settings"`):
  - Label: `"Detail"` (or `"Detail: How this test works"`) paired with `<ChevronUpIcon size={15} />` when open and `<ChevronDownIcon size={15} />` when closed.
  - Attributes: `type="button"`, `aria-expanded={open}`, `aria-controls="backtest-method-detail-panel"`.
- When `open` is `true`, render `#backtest-method-detail-panel` as a subtle bordered card (`rounded-lg border border-hairline bg-surface p-4 text-sm`) containing:
  - Header showing `detail.title`.
  - Three clearly separated sections (`Purpose`, `How to use`, `Simple example`), each with a concise uppercase/bold subheading (`text-xs font-semibold uppercase tracking-wide text-fg-muted`) and easy-to-read body text (`text-sm leading-relaxed text-fg-secondary`), using a light highlight box for `Simple example` so non-finance users can scan it immediately.
- Zero direct JSX duplication: `MethodDetailDropdown` looks up `METHOD_DETAILS[methodId]` cleanly without `if/else` or `switch` branches.

---

## 5. Verification

Run the web checks and production build from the repo root:

1. `npm --prefix apps/web run lint`
2. `npm --prefix apps/web run typecheck`
3. `npm --prefix apps/web run test`
4. `npm --prefix apps/web run build`
