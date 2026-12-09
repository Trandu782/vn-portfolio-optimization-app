/**
 * Plain-English explanations for all 51 financial ratios shown in the
 * Fundamentals Detail table (across General, Banks, Securities, and Insurance).
 */

export interface RatioDescription {
  summary: string;
  howToRead: string;
}

export const RATIO_DESCRIPTIONS: Record<string, RatioDescription> = {
  // Valuation (6)
  pe: {
    summary:
      "Shows how many dong investors currently pay for each dong of annual profit the company earns.",
    howToRead:
      "Lower can look cheaper relative to earnings, though fast-growing businesses often trade at higher multiples.",
  },
  pb: {
    summary:
      "Compares the company's share price to its net asset value per share (what shareholders own after paying off debts).",
    howToRead:
      "Lower often signals a modest valuation, while asset-light or high-return firms commonly trade at higher multiples.",
  },
  evToEbitda: {
    summary:
      "Measures the total price to buy the entire business (including net debt) relative to its core operating cash earnings.",
    howToRead:
      "Lower generally indicates a cheaper valuation, making it useful for comparing companies with different debt levels.",
  },
  dividendYield: {
    summary:
      "Shows the annual cash dividend paid to shareholders as a percentage of the current share price.",
    howToRead:
      "Higher provides more immediate cash income, though very high yields can sometimes warn of an unsustainable payout.",
  },
  eps: {
    summary:
      "The portion of a company's annual profit attributable to each individual share of stock.",
    howToRead:
      "Useful mostly for tracking a single company's profit progress over time rather than comparing across stocks with different share prices.",
  },
  bvps: {
    summary:
      "The company's net equity (assets minus all liabilities) divided across each share.",
    howToRead:
      "Steady growth over time shows the business is building underlying shareholder wealth; compare against share price via P/B.",
  },

  // Profitability (12)
  grossProfitMargin: {
    summary:
      "The percentage of sales revenue left over after paying the direct costs of producing goods or delivering services.",
    howToRead:
      "Higher is better, signaling stronger pricing power or lower direct production costs than peers.",
  },
  operatingProfitMargin: {
    summary:
      "The share of revenue remaining after covering both direct production costs and day-to-day operating expenses like staff and rent.",
    howToRead:
      "Higher is better, showing how efficiently management runs the core business before taxes and financing.",
  },
  netProfitMargin: {
    summary:
      "The final percentage of every dong of revenue that turns into bottom-line profit after all expenses, interest, and taxes.",
    howToRead:
      "Higher is better, indicating strong overall profitability and cost discipline.",
  },
  roe: {
    summary:
      "Measures how much profit the company generates for each dong of money shareholders have invested in the business.",
    howToRead:
      "Higher is generally better, though check debt levels too since heavy borrowing can artificially boost ROE.",
  },
  roa: {
    summary:
      "Shows how effectively the company turns all of its assets—buildings, equipment, inventory, and cash—into profit.",
    howToRead:
      "Higher is better, reflecting strong operational efficiency regardless of how the business is financed.",
  },
  roic: {
    summary:
      "Measures the return earned on all capital put into the business by both shareholders and lenders.",
    howToRead:
      "Higher is better; companies consistently earning above their cost of capital create lasting value.",
  },
  postTaxOnPreTax: {
    summary:
      "Shows the share of pre-tax profit the company keeps after paying corporate income tax.",
    howToRead:
      "Closer to 1.0 means a lower effective tax burden; sudden shifts usually reflect tax incentives or one-off adjustments.",
  },
  preTaxOnEbit: {
    summary:
      "Compares profit before tax to core operating profit, revealing how much interest costs or financial income eat into or add to earnings.",
    howToRead:
      "Closer to 1.0 (or above) means interest expense is light relative to operating profit; low values indicate heavy interest drag.",
  },
  nim: {
    summary:
      "For banks, measures the net interest earned on loans and investments minus the interest paid to depositors, relative to earning assets.",
    howToRead:
      "Higher is better, indicating stronger lending spreads and cheaper deposit funding.",
  },
  netProfitToToi: {
    summary:
      "Shows what percentage of a bank's total operating income becomes net profit after operating costs, loan-loss provisions, and taxes.",
    howToRead:
      "Higher is better, showing strong overall bank efficiency and low credit losses.",
  },
  preProvisionToToi: {
    summary:
      "The share of a bank's total operating income left after operating expenses, before setting aside reserves for bad loans.",
    howToRead:
      "Higher is better, reflecting core earnings power before credit-cycle swings.",
  },
  nonInterestToToi: {
    summary:
      "The percentage of a bank's income coming from fees, foreign exchange, payments, and services rather than lending interest.",
    howToRead:
      "Higher is generally positive because fee income diversifies revenue and ties up less capital than traditional lending.",
  },

  // Growth (4)
  epsGrowth: {
    summary:
      "How fast the company's profit per share grew compared with the same period a year earlier.",
    howToRead:
      "Higher is better, showing expanding earnings momentum for shareholders.",
  },
  bvpsGrowth: {
    summary:
      "How quickly the company's net asset value per share expanded over the past year.",
    howToRead:
      "Higher is better, indicating steady retained profits and balance-sheet compounding.",
  },
  ebitdaPerShareGrowth: {
    summary:
      "Year-over-year growth in core operating cash earnings per share before interest, taxes, and depreciation.",
    howToRead:
      "Higher is better, tracking underlying business momentum independent of financing and tax changes.",
  },
  loanGrowth: {
    summary:
      "How fast a bank's customer loan book grew compared with the prior year.",
    howToRead:
      "Higher points to stronger credit demand and market-share expansion, provided asset quality stays healthy.",
  },

  // Solvency (8)
  debtEquity: {
    summary:
      "Compares total borrowed money against shareholders' equity to show how much the business relies on debt.",
    howToRead:
      "Lower is generally safer, indicating less financial leverage and lower risk during downturns.",
  },
  debtAsset: {
    summary:
      "Shows what portion of the company's total assets is funded by debt rather than shareholder capital.",
    howToRead:
      "Lower is generally safer, meaning more of the business is owned outright with less debt burden.",
  },
  debtToEbitda: {
    summary:
      "Estimates how many years of current operating cash earnings it would take to pay off all debt.",
    howToRead:
      "Lower is better; high readings suggest heavy debt that could take many years of earnings to repay.",
  },
  payableToEquity: {
    summary:
      "Compares total liabilities—including supplier payables, customer advances, and debt—to shareholders' equity.",
    howToRead:
      "Lower is generally safer, though sectors like retail and real estate naturally carry higher payables.",
  },
  shortOnLongDebt: {
    summary:
      "Shows how much short-term debt (due within one year) the company carries relative to long-term debt.",
    howToRead:
      "Lower is generally safer, since heavy short-term debt creates frequent refinancing pressure.",
  },
  interestCoverage: {
    summary:
      "Measures how many times over the company's operating profit can pay its annual interest bill.",
    howToRead:
      "Higher is better; readings close to or below 1 signal that profits barely cover interest payments.",
  },
  equityToAsset: {
    summary:
      "The percentage of total assets funded directly by shareholders rather than creditors or lenders.",
    howToRead:
      "Higher is generally safer, providing a thicker capital cushion to absorb unexpected losses.",
  },
  assetToEquity: {
    summary:
      "Measures total assets relative to shareholders' equity, capturing overall financial leverage.",
    howToRead:
      "Lower means more conservative financing; higher indicates greater leverage amplifying both gains and losses.",
  },

  // Liquidity (9)
  currentRatio: {
    summary:
      "Compares short-term assets (cash, receivables, and inventory) against bills and debts due within the next year.",
    howToRead:
      "Higher gives more short-term breathing room; values comfortably above 1.0 indicate bills can be covered.",
  },
  quickRatio: {
    summary:
      "A stricter test of short-term bill coverage using only cash and near-cash receivables, excluding inventory.",
    howToRead:
      "Higher is better, showing the company can pay immediate obligations without relying on selling stock.",
  },
  cashToEquity: {
    summary:
      "Shows how much cash on hand the company holds as a percentage of its shareholders' equity.",
    howToRead:
      "Higher indicates a stronger cash buffer for emergencies, dividends, or opportunistic investments.",
  },
  cashToMarketCap: {
    summary:
      "Compares the company's cash reserves directly against its total stock-market valuation.",
    howToRead:
      "Higher means a larger slice of the stock price is backed by cash sitting on the balance sheet.",
  },
  ldr: {
    summary:
      "For banks, compares total customer loans against total customer deposits to show how deposits are deployed.",
    howToRead:
      "Depends on regulatory limits: too low leaves funds idle, while very high readings mean tighter funding liquidity.",
  },
  lar: {
    summary:
      "Shows what percentage of a bank's total assets is tied up in customer loans.",
    howToRead:
      "Depends on business model: higher indicates a classic lending focus rather than bond or interbank investing.",
  },
  loanToEarningAsset: {
    summary:
      "Measures customer loans as a share of all assets that earn interest or investment income for the bank.",
    howToRead:
      "Depends on strategy: higher reflects loan-driven growth, while lower reflects larger bond or interbank portfolios.",
  },
  depositToEarningAsset: {
    summary:
      "Shows how much of a bank's earning assets is funded by sticky customer deposits.",
    howToRead:
      "Context-dependent, though strong deposit funding usually provides cheaper and more stable liquidity than wholesale borrowing.",
  },
  liquidityToLiability: {
    summary:
      "Measures a bank's readily available liquid assets relative to its short-term and total liabilities.",
    howToRead:
      "Higher is safer, indicating the bank can comfortably handle sudden deposit withdrawals.",
  },

  // Efficiency (8)
  assetTurnover: {
    summary:
      "Shows how many dong of annual revenue the company generates for each dong of assets it owns.",
    howToRead:
      "Higher is better, signaling that the company squeezes more sales out of its asset base.",
  },
  revenueToWorkingCapital: {
    summary:
      "Measures how much sales revenue the business generates per dong of day-to-day working capital.",
    howToRead:
      "Higher generally indicates leaner, more efficient use of cash tied up in daily operations.",
  },
  daysReceivable: {
    summary:
      "The average number of days it takes the company to collect cash from customers after making a sale.",
    howToRead:
      "Lower is better, meaning customers pay faster and less cash sits tied up in unpaid invoices.",
  },
  daysInventory: {
    summary:
      "The average number of days inventory sits in warehouses or stores before being sold.",
    howToRead:
      "Lower is generally better, indicating brisk sales and lower risk of stale or unsold stock.",
  },
  daysPayable: {
    summary:
      "The average number of days the company takes to pay its own suppliers for purchases.",
    howToRead:
      "Higher can improve cash flow (holding cash longer), provided supplier relationships remain healthy.",
  },
  cashConversionCycle: {
    summary:
      "Total days cash stays tied up from paying for inventory until collecting cash from customer sales.",
    howToRead:
      "Lower is better (and negative can be great), meaning the company recovers cash quickly from operations.",
  },
  capexToFixedAsset: {
    summary:
      "Measures annual spending on new equipment and facilities as a percentage of existing fixed assets.",
    howToRead:
      "Context-dependent: higher shows heavy reinvestment for expansion, while lower suggests mature, cash-harvesting assets.",
  },
  cir: {
    summary:
      "For banks, shows what percentage of operating income is spent on staff, branches, technology, and overhead.",
    howToRead:
      "Lower is better, showing a leaner bank that keeps more of each dong of income.",
  },

  // Asset quality (4)
  npl: {
    summary:
      "The percentage of a bank's loans where borrowers have fallen seriously behind on payments (non-performing loans).",
    howToRead:
      "Lower is better, indicating healthier borrowers and fewer expected loan losses.",
  },
  provisionCoverage: {
    summary:
      "Shows how big a bank's bad-loan reserve buffer is compared with its current pool of non-performing loans.",
    howToRead:
      "Higher is safer—above 100% means reserves fully cover existing bad loans with room to spare.",
  },
  badDebtToAsset: {
    summary:
      "Measures troubled, non-performing loans as a percentage of the bank's total assets.",
    howToRead:
      "Lower is better, showing potential credit losses are small relative to the bank's overall balance sheet.",
  },
  writeoffRate: {
    summary:
      "The percentage of loans the bank formally wrote off as uncollectible during the period.",
    howToRead:
      "Lower is better, though occasional cleanups can reflect conservative management clearing old bad loans.",
  },
};

export function getRatioDescription(ratioKey: string): RatioDescription | null {
  return RATIO_DESCRIPTIONS[ratioKey] ?? null;
}
