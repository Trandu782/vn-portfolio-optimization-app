import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MOCK_TRADE_ROWS,
  TRADE_CSV_COLUMNS,
  aggregateTradesToHoldings,
  detectTabularFormat,
  importTabularCsv,
  parseTradeLogCsv,
  parseTradeLogRows,
  tradeLogToCsv,
  type TradeRow,
} from "./trade-log.ts";

test("MOCK_TRADE_ROWS round-trip cleanly through tradeLogToCsv and parseTradeLogCsv", () => {
  const csv = tradeLogToCsv(MOCK_TRADE_ROWS);
  assert.ok(csv.startsWith(TRADE_CSV_COLUMNS.join(",")));
  const result = parseTradeLogCsv(csv);
  assert.deepEqual(result.errors, []);
  assert.equal(result.tradeCount, MOCK_TRADE_ROWS.length);
  assert.ok(result.holdings.length >= 2);
});

test("moving-average aggregation averages multiple buys with fees and preserves avg_cost on partial sell", () => {
  const trades: TradeRow[] = [
    { date: "2024-01-10", symbol: "VNM", side: "BUY", shares: 100, price: 60000, fee: 0, line: 2 },
    { date: "2024-03-15", symbol: "VNM", side: "BUY", shares: 100, price: 70000, fee: 0, line: 3 },
    { date: "2024-06-01", symbol: "VNM", side: "SELL", shares: 50, price: 75000, fee: 5000, line: 4 },
    { date: "2024-02-01", symbol: "MWG", side: "BUY", shares: 100, price: 50000, fee: 15000, line: 5 },
  ];
  const result = aggregateTradesToHoldings(trades);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.closedSymbols, []);
  assert.deepEqual(result.holdings, [
    { symbol: "VNM", shares: 150, avg_cost: 65000, buy_date: "2024-01-10" },
    { symbol: "MWG", shares: 100, avg_cost: 50150, buy_date: "2024-02-01" },
  ]);
});

test("full exit followed by re-entry resets open-lot buy_date and avg_cost", () => {
  const trades: TradeRow[] = [
    { date: "2024-01-05", symbol: "FPT", side: "BUY", shares: 100, price: 90000, line: 2 },
    { date: "2024-02-01", symbol: "FPT", side: "SELL", shares: 100, price: 110000, line: 3 },
    { date: "2024-04-10", symbol: "FPT", side: "BUY", shares: 200, price: 120000, line: 4 },
  ];
  const result = aggregateTradesToHoldings(trades);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.closedSymbols, []);
  assert.deepEqual(result.holdings, [
    { symbol: "FPT", shares: 200, avg_cost: 120000, buy_date: "2024-04-10" },
  ]);
});

test("complete closure omits symbol from holdings and records it in closedSymbols", () => {
  const trades: TradeRow[] = [
    { date: "2024-01-05", symbol: "HPG", side: "BUY", shares: 100, price: 25000, line: 2 },
    { date: "2024-03-01", symbol: "HPG", side: "SELL", shares: 100, price: 28000, line: 3 },
  ];
  const result = aggregateTradesToHoldings(trades);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.holdings, []);
  assert.deepEqual(result.closedSymbols, ["HPG"]);
});

test("unsorted and same-day BUY/SELL rows sort BUY before SELL on identical dates", () => {
  const csv = [
    "date,symbol,side,shares,price,fee,note",
    "2024-05-01,ACB,SELL,50,26000,,same-day trim listed first",
    "2024-05-01,ACB,BUY,100,24000,,initial buy listed second",
  ].join("\n");
  const result = parseTradeLogCsv(csv);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.holdings, [
    { symbol: "ACB", shares: 50, avg_cost: 24000, buy_date: "2024-05-01" },
  ]);
});

test("oversell returns descriptive row error and leaves holdings empty", () => {
  const csv = [
    "date,symbol,side,shares,price,fee,note",
    "2024-01-10,VCB,BUY,100,85000,,",
    "2024-02-10,VCB,SELL,150,90000,,",
  ].join("\n");
  const result = parseTradeLogCsv(csv);
  assert.deepEqual(result.holdings, []);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0] ?? "", /VCB/);
  assert.match(result.errors[0] ?? "", /exceeds/);
  assert.match(result.errors[0] ?? "", /line 3/);
});

test("parses comma-formatted numbers and lowercase side, and rejects invalid date, fractional/negative shares, and formula tickers", () => {
  const validCsv = [
    "\uFEFFdate,symbol,side,shares,price,fee,note",
    '2024-01-15,vnm,buy,"1,000","50,000","15,000","quoted, note"',
  ].join("\n");
  const validResult = parseTradeLogCsv(validCsv);
  assert.deepEqual(validResult.errors, []);
  assert.deepEqual(validResult.holdings, [
    { symbol: "VNM", shares: 1000, avg_cost: 50015, buy_date: "2024-01-15" },
  ]);

  const invalidRows = [
    ["date", "symbol", "side", "shares", "price", "fee", "note"],
    ["2024-02-30", "VNM", "BUY", "100", "50000", "", ""],
    ["2024-02-15", "VNM", "BUY", "10.5", "50000", "", ""],
    ["2024-02-15", "VNM", "BUY", "-10", "50000", "", ""],
    ["2024-02-15", "=1+1", "BUY", "10", "50000", "", ""],
  ];
  const invalidParsed = parseTradeLogRows(invalidRows);
  assert.deepEqual(invalidParsed.trades, []);
  assert.equal(invalidParsed.errors.length, 4);
});

test("importTabularCsv auto-detects holdings vs trade_log and errors on unrecognized headers", () => {
  assert.equal(
    detectTabularFormat(["symbol", "shares", "avg_cost", "buy_date"]),
    "holdings",
  );
  assert.equal(
    detectTabularFormat(["date", "symbol", "side", "shares", "price", "fee", "note"]),
    "trade_log",
  );
  assert.equal(detectTabularFormat(["foo", "bar", "baz"]), null);

  const holdingsResult = importTabularCsv("symbol,shares,avg_cost,buy_date\nVNM,100,65000,2024-01-10");
  assert.equal(holdingsResult.format, "holdings");
  assert.deepEqual(holdingsResult.errors, []);
  assert.deepEqual(holdingsResult.holdings, [
    { symbol: "VNM", shares: 100, avg_cost: 65000, buy_date: "2024-01-10" },
  ]);

  const tradeResult = importTabularCsv(tradeLogToCsv(MOCK_TRADE_ROWS));
  assert.equal(tradeResult.format, "trade_log");
  assert.deepEqual(tradeResult.errors, []);
  assert.equal(tradeResult.tradeCount, MOCK_TRADE_ROWS.length);

  const unknownResult = importTabularCsv("ticker,qty,cost\nVNM,100,65000");
  assert.deepEqual(unknownResult.holdings, []);
  assert.equal(unknownResult.errors.length, 1);
  assert.match(unknownResult.errors[0] ?? "", /header/i);
});
