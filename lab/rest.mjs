// Holds the background run at rest under the real Task Scheduler and samples it from outside.
import { existsSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { alive, DATA, json, log, OUT, processes, ps, sample, startRun, task, wait } from "./lib.mjs";
const minutes = Number(process.env.MINUTES ?? 20);
const trace = spawn("powershell", ["-NoProfile", "-Command", `Register-CimIndicationEvent -ClassName Win32_ProcessStartTrace -SourceIdentifier s | Out-Null; while($true){ $e=Wait-Event -SourceIdentifier s; $n=$e.SourceEventArgs.NewEvent; [Console]::Out.WriteLine("$(Get-Date -Format o) $($n.ProcessID) $($n.ParentProcessID) $($n.ProcessName)"); Remove-Event -EventIdentifier $e.EventIdentifier }`], { stdio: ["ignore", "pipe", "inherit"] });
trace.stdout.on("data", (chunk) => appendFileSync(join(OUT, "starts.txt"), chunk));
const kind = process.env.KIND ?? "rest";
if (kind === "load") {
  const load = spawn(process.execPath, ["lab/load.mjs"], { stdio: "inherit" });
  let over = false;
  load.on("exit", (code) => { over = true; log(`load driver exited ${code}`); if (code) process.exit(1); });
  for (let i = 0; i < 120 && !existsSync(join(OUT, "load-seeded")); i++) await wait(500);
}
const run = await startRun(true);
if (kind === "load") {
  await wait(5000);
  writeFileSync(join(OUT, "run-up"), "");
  for (let i = 0; i < 400 && !existsSync(join(OUT, "load-up")); i++) await wait(1000);
  log(`load up ${existsSync(join(OUT, "load-up"))}`);
}
log(`run ${JSON.stringify(run)} task ${JSON.stringify(task())}`);
log(processes());
const rows = [];
const until = Date.now() + minutes * 60_000;
while (Date.now() < until && run && alive(run.pid)) {
  const row = sample(run.pid);
  rows.push(row);
  appendFileSync(join(OUT, "rest.jsonl"), JSON.stringify(row) + "\n");
  if (rows.length % 8 === 1) log(JSON.stringify(row));
  await wait(14_000);
}
log(`alive ${run ? alive(run.pid) : null} task ${JSON.stringify(task())}`);
log(processes());
log(`stop record ${JSON.stringify(json("run-last-stop.json"))} note ${JSON.stringify(json("run.json"))}`);
trace.kill();
if (rows.length < 4) process.exit(1);
const slope = (key) => { const later = rows.slice(Math.floor(rows.length / 4)); const n = later.length; const x = later.map((r) => Date.parse(r.at) / 3_600_000); const y = later.map((r) => r[key]); const mx = x.reduce((a, b) => a + b) / n; const my = y.reduce((a, b) => a + b) / n; return +(x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / x.reduce((s, v) => s + (v - mx) ** 2, 0)).toFixed(2); };
log(`per hour: ${JSON.stringify(Object.fromEntries(["handles", "threads", "privateMB", "workingMB", "virtualGB", "nonpagedKB"].map((k) => [k, slope(k)])))}`);
process.exit(0);
