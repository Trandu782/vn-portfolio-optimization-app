/**
 * Pure trading-history CSV parser, format detector, and moving-average holdings aggregator.
 *
 * Zero React/DOM/npm dependencies so it runs directly under `node --test`.
 */

import { isIsoDate, isValidTickerSymbol } from "./portfolio.ts";
import { parseHoldingsCsv, sanitizeCsvCell, type CsvHolding } from "./portfolio-csv.ts";

export type TradeSide = "BUY" | "SELL";

export interface TradeRow {
  date: string;
  symbol: string;
  side: TradeSide;
  shares: number;
  price: number;
  fee?: number;
  note?: string;
  line?: number;
}

export interface TradeAggregationResult {
  holdings: CsvHolding[];
  tradeCount: number;
  closedSymbols: string[];
  errors: string[];
}

export interface TabularImportResult extends TradeAggregationResult {
  format: "trade_log" | "holdings";
}

export const TRADE_CSV_COLUMNS = [
  "date",
  "symbol",
  "side",
  "shares",
  "price",
  "fee",
  "note",
] as const;

export const MOCK_TRADE_ROWS: readonly TradeRow[] = [
  {
    date: "2024-03-15",
    symbol: "VNM",
    side: "BUY",
    shares: 200,
    price: 67500,
    fee: 20250,
    note: "Initial accumulation",
  },
  {
    date: "2024-06-10",
    symbol: "VNM",
    side: "BUY",
    shares: 100,
    price: 64500,
    fee: 9675,
    note: "Add on pullback",
  },
  {
    date: "2024-04-02",
    symbol: "FPT",
    side: "BUY",
    shares: 300,
    price: 112000,
    fee: 50400,
    note: "Core tech position",
  },
  {
    date: "2024-09-18",
    symbol: "FPT",
    side: "SELL",
    shares: 100,
    price: 134000,
    fee: 20100,
    note: "Partial profit taking",
  },
];

const CLEAN_INT_RE = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/;
const REQUIRED_TRADE_HEADERS = ["date", "symbol", "side", "shares", "price"] as const;
const HOLDINGS_REQUIRED_HEADERS = ["symbol", "shares", "avg_cost"] as const;
const HOLDINGS_ALLOWED_HEADERS = new Set(["symbol", "shares", "avg_cost", "buy_date"]);

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/**
 * RFC 4180-aware CSV splitter returning each physical/logical row as trimmed cell strings.
 */
export function parseCsvMatrix(text: string): string[][] {
  const clean = stripBom(text).replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows;
}

/**
 * Detect whether a header row represents a trade log or a holdings snapshot.
 */
export function detectTabularFormat(headers: readonly string[]): "trade_log" | "holdings" | null {
  const normalized = headers
    .map((h) => stripBom(h).trim().toLowerCase())
    .filter((h) => h !== "");

  if (normalized.length === 0) {
    return null;
  }

  const headerSet = new Set(normalized);
  if (REQUIRED_TRADE_HEADERS.every((col) => headerSet.has(col))) {
    return "trade_log";
  }

  if (
    HOLDINGS_REQUIRED_HEADERS.every((col) => headerSet.has(col)) &&
    normalized.every((col) => HOLDINGS_ALLOWED_HEADERS.has(col))
  ) {
    return "holdings";
  }

  return null;
}

/**
 * Serialize trade rows into a formula-injection-safe CSV string.
 */
export function tradeLogToCsv(rows: readonly TradeRow[]): string {
  const lines = rows.map((row) =>
    [
      sanitizeCsvCell(row.date),
      sanitizeCsvCell(row.symbol),
      sanitizeCsvCell(row.side),
      sanitizeCsvCell(row.shares),
      sanitizeCsvCell(row.price),
      sanitizeCsvCell(row.fee ?? ""),
      sanitizeCsvCell(row.note ?? ""),
    ].join(","),
  );
  return [TRADE_CSV_COLUMNS.join(","), ...lines].join("\n");
}

function parseWholeNumberCell(
  raw: string,
  field: string,
  line: number,
  options: { required: boolean; allowZero: boolean },
  errors: string[],
): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") {
    if (options.required) {
      errors.push(`line ${line}: ${field} is required`);
      return null;
    }
    return 0;
  }

  if (!CLEAN_INT_RE.test(trimmed)) {
    errors.push(`line ${line}: ${field} must be a non-negative whole number (got "${trimmed}")`);
    return null;
  }

  const parsed = Number(trimmed.replace(/,/g, ""));
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    errors.push(`line ${line}: ${field} must be a non-negative whole number (got "${trimmed}")`);
    return null;
  }

  if (!options.allowZero && parsed === 0) {
    errors.push(`line ${line}: ${field} must be greater than zero`);
    return null;
  }

  return parsed;
}

/**
 * Parse a 2D table of strings (with header row first) into validated TradeRow objects.
 */
export function parseTradeLogRows(
  rows: readonly (readonly string[])[],
): { trades: TradeRow[]; errors: string[] } {
  const indexedNonEmpty: Array<{ line: number; cells: string[] }> = [];
  rows.forEach((cells, idx) => {
    const trimmedCells = cells.map((cell) => cell.trim());
    if (trimmedCells.some((cell) => cell !== "")) {
      indexedNonEmpty.push({ line: idx + 1, cells: trimmedCells });
    }
  });

  if (indexedNonEmpty.length === 0) {
    return { trades: [], errors: ["Trade log is empty."] };
  }

  const headerRow = indexedNonEmpty[0]!;
  const normalizedHeaders = headerRow.cells.map((h) => stripBom(h).trim().toLowerCase());
  if (detectTabularFormat(normalizedHeaders) !== "trade_log") {
    return {
      trades: [],
      errors: [
        `line ${headerRow.line}: unrecognized trade-log header. Expected columns: date, symbol, side, shares, price.`,
      ],
    };
  }

  const colIndex = new Map<string, number>();
  normalizedHeaders.forEach((name, idx) => {
    if (name !== "" && !colIndex.has(name)) {
      colIndex.set(name, idx);
    }
  });

  const dateCol = colIndex.get("date")!;
  const symbolCol = colIndex.get("symbol")!;
  const sideCol = colIndex.get("side")!;
  const sharesCol = colIndex.get("shares")!;
  const priceCol = colIndex.get("price")!;
  const feeCol = colIndex.get("fee");
  const noteCol = colIndex.get("note");

  const errors: string[] = [];
  const trades: TradeRow[] = [];

  for (let i = 1; i < indexedNonEmpty.length; i += 1) {
    const { line, cells } = indexedNonEmpty[i]!;
    const date = (cells[dateCol] ?? "").trim();
    const symbol = (cells[symbolCol] ?? "").trim().toUpperCase();
    const rawSide = (cells[sideCol] ?? "").trim().toUpperCase();

    let rowValid = true;

    if (!isIsoDate(date)) {
      errors.push(`line ${line}: date must be YYYY-MM-DD (got "${date}")`);
      rowValid = false;
    }

    if (symbol === "") {
      errors.push(`line ${line}: symbol is required`);
      rowValid = false;
    } else if (!isValidTickerSymbol(symbol)) {
      errors.push(`line ${line}: symbol "${symbol}" is invalid`);
      rowValid = false;
    }

    if (rawSide !== "BUY" && rawSide !== "SELL") {
      errors.push(`line ${line}: side must be BUY or SELL (got "${cells[sideCol] ?? ""}")`);
      rowValid = false;
    }

    const side: TradeSide = rawSide === "SELL" ? "SELL" : "BUY";
    const shares = parseWholeNumberCell(
      cells[sharesCol] ?? "",
      "shares",
      line,
      { required: true, allowZero: false },
      errors,
    );
    if (shares === null) {
      rowValid = false;
    }

    const price = parseWholeNumberCell(
      cells[priceCol] ?? "",
      "price",
      line,
      { required: true, allowZero: side === "SELL" },
      errors,
    );
    if (price === null) {
      rowValid = false;
    }

    const fee =
      feeCol === undefined
        ? 0
        : parseWholeNumberCell(
            cells[feeCol] ?? "",
            "fee",
            line,
            { required: false, allowZero: true },
            errors,
          );
    if (fee === null) {
      rowValid = false;
    }

    if (!rowValid || shares === null || price === null || fee === null) {
      continue;
    }

    const note = noteCol !== undefined ? (cells[noteCol] ?? "").trim() : "";
    const trade: TradeRow = { date, symbol, side, shares, price, fee, line };
    if (note !== "") {
      trade.note = note;
    }
    trades.push(trade);
  }

  if (errors.length > 0) {
    return { trades: [], errors };
  }

  return { trades, errors: [] };
}

/**
 * Aggregate validated trade rows into open holdings using moving-average cost basis.
 * Same-day trades are ordered BUY before SELL so intraday additions precede reductions.
 */
export function aggregateTradesToHoldings(trades: readonly TradeRow[]): TradeAggregationResult {
  const sorted = [...trades].sort((a, b) => {
    const dateDiff = a.date.localeCompare(b.date);
    if (dateDiff !== 0) {
      return dateDiff;
    }
    const sideDiff = (a.side === "BUY" ? 0 : 1) - (b.side === "BUY" ? 0 : 1);
    if (sideDiff !== 0) {
      return sideDiff;
    }
    return (a.line ?? 0) - (b.line ?? 0);
  });

  const states = new Map<
    string,
    { shares: number; totalCost: number; buyDate: string | null }
  >();
  const errors: string[] = [];

  for (const trade of sorted) {
    const symbol = trade.symbol.trim().toUpperCase();
    const state = states.get(symbol) ?? { shares: 0, totalCost: 0, buyDate: null };

    if (trade.side === "BUY") {
      if (state.shares === 0) {
        state.buyDate = trade.date;
      }
      state.totalCost += trade.shares * trade.price + (trade.fee ?? 0);
      state.shares += trade.shares;
    } else {
      if (trade.shares > state.shares) {
        const lineRef = trade.line !== undefined ? `line ${trade.line}: ` : "";
        errors.push(
          `${lineRef}SELL ${trade.shares} ${symbol} on ${trade.date} exceeds held shares (${state.shares})`,
        );
        states.set(symbol, state);
        continue;
      }
      state.totalCost = Math.round(
        state.totalCost * ((state.shares - trade.shares) / state.shares),
      );
      state.shares -= trade.shares;
      if (state.shares === 0) {
        state.totalCost = 0;
        state.buyDate = null;
      }
    }

    states.set(symbol, state);
  }

  if (errors.length > 0) {
    return { holdings: [], tradeCount: trades.length, closedSymbols: [], errors };
  }

  const holdings: CsvHolding[] = [];
  const closedSymbols: string[] = [];

  for (const [symbol, state] of states.entries()) {
    if (state.shares > 0) {
      const holding: CsvHolding = {
        symbol,
        shares: state.shares,
        avg_cost: Math.round(state.totalCost / state.shares),
      };
      if (state.buyDate !== null) {
        holding.buy_date = state.buyDate;
      }
      holdings.push(holding);
    } else {
      closedSymbols.push(symbol);
    }
  }

  return {
    holdings,
    tradeCount: trades.length,
    closedSymbols,
    errors: [],
  };
}

/**
 * Parse a trade-log CSV text and aggregate into moving-average holdings.
 */
export function parseTradeLogCsv(text: string): TradeAggregationResult {
  const matrix = parseCsvMatrix(text);
  const parsed = parseTradeLogRows(matrix);
  if (parsed.errors.length > 0) {
    return {
      holdings: [],
      tradeCount: 0,
      closedSymbols: [],
      errors: parsed.errors,
    };
  }
  return aggregateTradesToHoldings(parsed.trades);
}

/**
 * Auto-detect whether a CSV file is a trade log or a holdings snapshot and parse it.
 */
export function importTabularCsv(text: string): TabularImportResult {
  const cleanText = stripBom(text);
  const matrix = parseCsvMatrix(cleanText);
  const firstNonEmpty = matrix.find((row) => row.some((cell) => cell.trim() !== ""));
  if (!firstNonEmpty) {
    return {
      format: "trade_log",
      holdings: [],
      tradeCount: 0,
      closedSymbols: [],
      errors: ["Spreadsheet is empty."],
    };
  }

  const format = detectTabularFormat(firstNonEmpty);
  if (format === "trade_log") {
    const res = parseTradeLogRows(matrix);
    if (res.errors.length > 0) {
      return {
        format: "trade_log",
        holdings: [],
        tradeCount: 0,
        closedSymbols: [],
        errors: res.errors,
      };
    }
    return {
      format: "trade_log",
      ...aggregateTradesToHoldings(res.trades),
    };
  }

  if (format === "holdings") {
    const res = parseHoldingsCsv(cleanText);
    return {
      format: "holdings",
      holdings: res.holdings,
      tradeCount: 0,
      closedSymbols: [],
      errors: res.errors,
    };
  }

  return {
    format: "trade_log",
    holdings: [],
    tradeCount: 0,
    closedSymbols: [],
    errors: [
      "Unrecognized header row. Expected trade log columns (date, symbol, side, shares, price) or holdings columns (symbol, shares, avg_cost, buy_date).",
    ],
  };
}
