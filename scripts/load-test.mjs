#!/usr/bin/env node
/**
 * Load test for the LearnBridge `rpc` function (tracker P10-10).
 *
 * Simulates learners sitting in live lessons by calling the same operations, at the same
 * intervals, as the app does (src/components/live/*). Run it against STAGING or the emulator,
 * never against production with real school data.
 *
 *   node scripts/load-test.mjs --url <rpc url> --tokens tokens.txt --lesson <lessonId> \
 *        [--users 30] [--seconds 120] [--scenario lesson|dashboard]
 *
 * --url      the rpc callable, e.g. https://africa-south1-<project>.cloudfunctions.net/rpc
 *            or http://127.0.0.1:5001/<project>/africa-south1/rpc for the emulator.
 * --tokens   a text file of Firebase ID tokens, one per line, one per virtual user (a token is
 *            reused if there are fewer lines than users). Tokens last an hour. Use test
 *            accounts that are admitted to the lesson.
 * --lesson   id of a live lesson the test accounts are in (scenario "lesson").
 * Prints requests, errors and latency percentiles per operation, and a verdict against the
 * targets in docs/performance.md. Exits 1 when a target is missed.
 */
import { readFileSync } from "node:fs";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
}
const url = args.get("url");
const tokenFile = args.get("tokens");
const lesson = args.get("lesson");
const users = Number(args.get("users") ?? 30);
const seconds = Number(args.get("seconds") ?? 120);
const scenario = args.get("scenario") ?? "lesson";
if (!url || !tokenFile || (scenario === "lesson" && !lesson)) {
  console.error(
    "Usage: node scripts/load-test.mjs --url <rpc url> --tokens <file> --lesson <id> [--users 30] [--seconds 120] [--scenario lesson|dashboard]",
  );
  process.exit(2);
}
if (/cloudfunctions\.net\/rpc/.test(url) && !args.has("i-know-this-is-not-production")) {
  console.error(
    "Refusing to run against a cloudfunctions.net URL without --i-know-this-is-not-production yes.",
  );
  console.error("Use a staging project. Production has real learners' data and real cost.");
  process.exit(2);
}
const tokens = readFileSync(tokenFile, "utf8")
  .split(/\r?\n/)
  .map((t) => t.trim())
  .filter(Boolean);
if (!tokens.length) {
  console.error("No tokens in the file.");
  process.exit(2);
}

// What a learner's browser polls while in a lesson, and how often (milliseconds). Keep in step
// with refetchInterval in src/components/live/*.tsx.
const LESSON_POLLS = [
  { name: "live_chat_messages", every: 4000, args: () => ({ p_lesson_id: lesson, p_after_id: 0 }) },
  { name: "my_hand", every: 5000, args: () => ({ p_lesson_id: lesson }) },
  { name: "live_board_state", every: 8000, args: () => ({ p_lesson_id: lesson }) },
  { name: "live_lesson_roster", every: 4000, args: () => ({ p_lesson_id: lesson }) },
];
const DASHBOARD_POLLS = [
  { name: "my_learning_overview", every: 3000, args: () => ({}) },
  { name: "my_family_overview", every: 3000, args: () => ({}) },
];
const polls = scenario === "dashboard" ? DASHBOARD_POLLS : LESSON_POLLS;

// Targets (docs/performance.md): 95th percentile under 1.5 s, under 1% errors.
const TARGET_P95_MS = 1500;
const TARGET_ERROR_RATE = 0.01;

const stats = new Map();
const note = (name, ms, ok) => {
  const s = stats.get(name) ?? { ms: [], errors: 0 };
  s.ms.push(ms);
  if (!ok) s.errors += 1;
  stats.set(name, s);
};

async function call(token, name, argsObj) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ data: { name, args: argsObj } }),
    });
    await res.text();
    note(name, performance.now() - t0, res.ok);
  } catch {
    note(name, performance.now() - t0, false);
  }
}

const stopAt = Date.now() + seconds * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function virtualUser(i) {
  const token = tokens[i % tokens.length];
  await sleep(Math.random() * 2000); // spread the start so users aren't in lockstep
  await Promise.all(
    polls.map(async (p) => {
      while (Date.now() < stopAt) {
        await call(token, p.name, p.args());
        await sleep(p.every * (0.9 + Math.random() * 0.2));
      }
    }),
  );
}

const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;

console.log(`Scenario ${scenario}: ${users} users for ${seconds}s against ${url}`);
await Promise.all(Array.from({ length: users }, (_, i) => virtualUser(i)));

let failed = false;
console.log("\noperation               requests  errors   p50 ms   p95 ms   p99 ms");
let total = 0;
for (const [name, s] of stats) {
  const sorted = [...s.ms].sort((a, b) => a - b);
  total += sorted.length;
  const p95 = pct(sorted, 0.95);
  const errRate = s.errors / sorted.length;
  if (p95 > TARGET_P95_MS || errRate > TARGET_ERROR_RATE) failed = true;
  console.log(
    `${name.padEnd(22)} ${String(sorted.length).padStart(8)} ${String(s.errors).padStart(7)} ${pct(sorted, 0.5).toFixed(0).padStart(8)} ${p95.toFixed(0).padStart(8)} ${pct(sorted, 0.99).toFixed(0).padStart(8)}`,
  );
}
console.log(`\n${total} requests, ${(total / seconds).toFixed(1)} per second.`);
console.log(
  failed ? "RESULT: a target was missed (p95 > 1500 ms or errors > 1%)." : "RESULT: targets met.",
);
process.exit(failed ? 1 : 0);
