#!/usr/bin/env node
// Cost and quality report over `claude plugin eval --json <file> --keep-temp` runs.
// Reads each run's trace.jsonl (kept by --keep-temp) for tokens, API calls, tool calls and errors.
//
//   node evals/_tools/cost-report.mjs <result.json> [--json out.json]            one series
//   node evals/_tools/cost-report.mjs <before.json> <after.json> [--json out]    compare two series
//
// Per run: cost (total_cost_usd: main session + subagents; judge cost excluded), wall-clock latency,
// tokens per kind summed over every model (input, output, cache read, cache write), API calls (distinct
// assistant message ids, main + subagents), tool calls (tool_use blocks), tool errors (is_error results).
import fs from "node:fs";

const args = process.argv.slice(2);
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const files = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--json");
if (files.length < 1 || files.length > 2) {
  console.error("Usage: cost-report.mjs <result.json> [<after.json>] [--json out.json]");
  process.exit(2);
}

function traceMetrics(path) {
  const m = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, apiCalls: 0, toolCalls: 0, toolErrors: 0, byModel: {}, traceMissing: false };
  if (!path || !fs.existsSync(path)) return { ...m, traceMissing: true };
  const ids = new Set();
  for (const line of fs.readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.type === "assistant") {
      if (j.message?.id) ids.add(j.message.id);
      for (const c of j.message?.content ?? []) if (c.type === "tool_use") m.toolCalls++;
    }
    if (j.type === "user" && Array.isArray(j.message?.content)) {
      for (const c of j.message.content) if (c.type === "tool_result" && c.is_error) m.toolErrors++;
    }
    if (j.type === "result") {
      for (const [model, u] of Object.entries(j.modelUsage ?? {})) {
        m.input += u.inputTokens ?? 0;
        m.output += u.outputTokens ?? 0;
        m.cacheRead += u.cacheReadInputTokens ?? 0;
        m.cacheWrite += u.cacheCreationInputTokens ?? 0;
        m.byModel[model] = (m.byModel[model] ?? 0) + (u.costUSD ?? 0);
      }
    }
  }
  m.apiCalls = ids.size;
  return m;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const k = Math.floor(s.length / 2);
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

function series(file) {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const cases = {};
  for (const c of d.cases ?? []) {
    const runs = (c.arms?.with ?? []).map((r) => ({
      score: r.score, passed: r.passed, cost: r.costUsd, latency: r.durationSeconds, turns: r.turns,
      error: r.error, failed: (r.graders ?? []).filter((g) => g.scored !== false && !g.passed).map((g) => `${g.name}: ${g.explanation}`),
      ...traceMetrics(r.tracePath),
    }));
    cases[c.name] = runs;
  }
  return { file, suite: d.suite, cases };
}

function summarize(runs) {
  const pick = (k) => runs.map((r) => r[k]);
  return {
    runs: runs.length,
    passRate: runs.filter((r) => r.passed).length / (runs.length || 1),
    meanScore: pick("score").reduce((a, b) => a + b, 0) / (runs.length || 1),
    medCost: median(pick("cost")), minCost: Math.min(...pick("cost")), maxCost: Math.max(...pick("cost")),
    medLatency: median(pick("latency")), minLatency: Math.min(...pick("latency")), maxLatency: Math.max(...pick("latency")),
    medInput: median(pick("input")), medOutput: median(pick("output")),
    medCacheRead: median(pick("cacheRead")), medCacheWrite: median(pick("cacheWrite")),
    medApiCalls: median(pick("apiCalls")), medToolCalls: median(pick("toolCalls")), toolErrors: pick("toolErrors").reduce((a, b) => a + b, 0),
    errors: runs.filter((r) => r.error).map((r) => r.error),
    failures: runs.flatMap((r) => r.failed),
    traceMissing: runs.some((r) => r.traceMissing),
  };
}

const usd = (x) => `$${x.toFixed(3)}`;
const k = (x) => (x >= 1000 ? `${(x / 1000).toFixed(1)}k` : String(Math.round(x)));
const pct = (a, b) => (b ? `${(((a - b) / b) * 100).toFixed(0)}%` : "—");

// An input may also be a summary written earlier with --json (traces of kept runs are not needed again).
const load = (file) => {
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  if (Array.isArray(d)) return { ...d[0], file };
  const s = series(file);
  return { file, cases: Object.fromEntries(Object.entries(s.cases).map(([n, r]) => [n, summarize(r)])) };
};
const out = files.map(load);

for (const s of out) {
  console.log(`\n## ${s.file}\n`);
  console.log("| Case | Runs | Pass | Median cost (min–max) | Median latency (min–max) | Input | Output | Cache read | Cache write | API calls | Tool calls | Tool errors |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const [n, x] of Object.entries(s.cases)) {
    console.log(`| ${n} | ${x.runs} | ${(x.passRate * 100).toFixed(0)}% | ${usd(x.medCost)} (${usd(x.minCost)}–${usd(x.maxCost)}) | ${x.medLatency}s (${x.minLatency}–${x.maxLatency}) | ${k(x.medInput)} | ${k(x.medOutput)} | ${k(x.medCacheRead)} | ${k(x.medCacheWrite)} | ${x.medApiCalls} | ${x.medToolCalls} | ${x.toolErrors} |`);
  }
  const fails = Object.entries(s.cases).flatMap(([n, x]) => [...x.errors.map((e) => `${n}: run error ${e}`), ...x.failures.map((f) => `${n}: ${f}`)]);
  console.log(`\nFailed graders / run errors: ${fails.length ? "\n- " + fails.join("\n- ") : "none"}`);
  if (Object.values(s.cases).some((x) => x.traceMissing)) console.log("\n⚠ some traces are missing (run without --keep-temp?): token and call columns are incomplete");
}

if (out.length === 2) {
  const [a, b] = out;
  console.log("\n## Before → after (medians)\n");
  console.log("| Case | Pass | Cost | Δ cost | Latency | Δ latency | Input+cache tokens | Δ tokens |");
  console.log("|---|---|---|---|---|---|---|---|");
  for (const n of Object.keys(a.cases)) {
    const x = a.cases[n], y = b.cases[n];
    if (!y) continue;
    const tx = x.medInput + x.medCacheRead + x.medCacheWrite, ty = y.medInput + y.medCacheRead + y.medCacheWrite;
    console.log(`| ${n} | ${(x.passRate * 100).toFixed(0)}% → ${(y.passRate * 100).toFixed(0)}% | ${usd(x.medCost)} → ${usd(y.medCost)} | ${pct(y.medCost, x.medCost)} | ${x.medLatency}s → ${y.medLatency}s | ${pct(y.medLatency, x.medLatency)} | ${k(tx)} → ${k(ty)} | ${pct(ty, tx)} |`);
  }
}

if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 2));
