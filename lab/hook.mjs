// The lab's own first line of the app: does what C:\lab\hook\do.txt says, and counts what the app starts.
import { createRequire, syncBuiltinESMExports } from "node:module";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
const require = createRequire(import.meta.url);
const HOOK = "C:\\lab\\hook\\";
const say = (line) => { try { appendFileSync(`${HOOK}said.txt`, `${new Date().toISOString()} ${process.pid} ${line}\n`); } catch {} };
if (process.argv.includes("run")) {
  // The clock moved forward: intervals of a second or more, waits of 20 seconds or more and Date run `fast` times as fast.
  const fast = existsSync(`${HOOK}fast.txt`) ? Number(readFileSync(`${HOOK}fast.txt`, "utf8")) : 0;
  if (fast) {
    const timers = require("node:timers");
    const later = require("node:timers/promises");
    const every = globalThis.setInterval, once = globalThis.setTimeout, soon = later.setTimeout;
    const interval = (run, ms, ...rest) => every(run, ms >= 1000 ? Math.max(20, ms / fast) : ms, ...rest);
    const timeout = Object.assign((run, ms, ...rest) => once(run, ms >= 20000 ? ms / fast : ms, ...rest), { [require("node:util").promisify.custom]: (ms, ...rest) => soon(ms >= 20000 ? ms / fast : ms, ...rest) });
    globalThis.setInterval = timers.setInterval = interval;
    globalThis.setTimeout = timers.setTimeout = timeout;
    later.setTimeout = (ms, ...rest) => soon(ms >= 20000 ? ms / fast : ms, ...rest);
    const Real = Date, from = Real.now();
    const now = () => Math.round(from + (Real.now() - from) * fast);
    globalThis.Date = class Date extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
    syncBuiltinESMExports();
    every(() => say(`clock moved ${((now() - from) / 3600000).toFixed(2)} h`), 60000).unref();
  }
  const threads = require("node:worker_threads");
  const counts = {};
  const Real = threads.Worker;
  threads.Worker = class extends Real { constructor(...args) { super(...args); const key = /statfsSync/.test(String(args[0])) ? (args[1]?.workerData ? "disk-once" : "disk-kept") : "other"; counts[key] = (counts[key] ?? 0) + 1; this.once("exit", () => { counts.ended = (counts.ended ?? 0) + 1; }); } };
  syncBuiltinESMExports();
  setInterval(() => say(JSON.stringify({ counts, memory: process.memoryUsage() })), 60_000).unref();
  if (existsSync(`${HOOK}switches.txt`)) {
    const { app } = require("electron");
    for (const line of readFileSync(`${HOOK}switches.txt`, "utf8").split(/\r?\n/).filter(Boolean)) {
      if (line === "software") app.disableHardwareAcceleration(); else app.commandLine.appendSwitch(...line.split("="));
      say(`switch ${line}`);
    }
  }
  say("up");
  setInterval(() => {
    if (!existsSync(`${HOOK}do.txt`)) return;
    const word = readFileSync(`${HOOK}do.txt`, "utf8").trim();
    rmSync(`${HOOK}do.txt`, { force: true });
    say(`do ${word}`);
    if (word === "crash") process.crash();
    if (word === "oom-main") { const keep = []; for (;;) keep.push(new Array(1e5).fill(0).map((_, i) => ({ i }))); }
    if (word === "busy") { let kept = []; setInterval(() => { try { kept.push(new Array(2e5).fill(0).map((_, i) => ({ i, s: `row ${i}` }))); if (kept.length > 30) kept = []; } catch (error) { say(`busy ${error}`); } }, 40); }
    if (word === "oom-worker") new Real("const k=[]; for(;;) k.push(new Array(1e5).fill(0).map((_, i) => ({ i })))", { eval: true });
    if (word === "oom-malloc") {
      // Memory outside JavaScript's own, taken the way SQLite and compression take it, until Windows gives no more.
      const keep = []; const zlib = require("node:zlib"); let full = false;
      const grow = () => {
        if (!full) { try { for (let n = 0; n < 4; n++) keep.push(Buffer.alloc(64 << 20, 1)); } catch (error) { full = true; say(`full at ${Math.round(process.memoryUsage().rss / 1048576)} MB: ${error}`); } }
        else for (let n = 0; n < 200; n++) { try { keep.push(zlib.createDeflate({ memLevel: 9, windowBits: 15 })); } catch (error) { say(`malloc ${error}`); } }
        setTimeout(grow, 5);
      };
      grow();
    }
    if (word === "oom-native") { const keep = []; const grow = () => { try { for (let n = 0; n < 4; n++) keep.push(Buffer.alloc(64 << 20, 1)); } catch (error) { say(`native ${error}`); } setTimeout(grow, 5); }; grow(); }
  }, 500);
}
