// Starts and ends worker threads one at a time in Electron's main process, as the app's 30-second
// disk recheck does, and prints what the process holds after each batch.
const { app } = require("electron");
const { Worker } = require("node:worker_threads");
const { execFileSync } = require("node:child_process");
const READ = `
  const { statSync, statfsSync, realpathSync } = require("node:fs");
  const { createHash } = require("node:crypto");
  const { parentPort, workerData } = require("node:worker_threads");
  for (const path of workerData) { const s = statSync(path, { bigint: true }); statfsSync(path, { bigint: true });
    parentPort.postMessage([path, createHash("sha256").update(realpathSync(path) + s.dev).digest("hex")]); }
`;
const total = Number(process.argv.find((a) => a.startsWith("--total="))?.slice(8) ?? 3000);
const step = Number(process.argv.find((a) => a.startsWith("--step="))?.slice(7) ?? 500);
const hold = (n) => {
  const out = execFileSync("powershell", ["-NoProfile", "-Command", `$p=Get-Process -Id ${process.pid}; "$($p.HandleCount) $($p.Threads.Count) $([math]::Round($p.PrivateMemorySize64/1MB,1)) $([math]::Round($p.WorkingSet64/1MB,1)) $([math]::Round($p.VirtualMemorySize64/1GB,2)) $([math]::Round($p.NonpagedSystemMemorySize64/1KB)) $([math]::Round($p.PagedSystemMemorySize64/1KB))"`], { encoding: "utf8" }).trim().split(" ");
  console.log(JSON.stringify({ ended: n, handles: +out[0], threads: +out[1], privateMB: +out[2], workingMB: +out[3], virtualGB: +out[4], nonpagedKB: +out[5], pagedKB: +out[6], heapMB: Math.round(process.memoryUsage().heapUsed / 1048576) }));
};
const one = () => new Promise((done) => {
  const w = new Worker(READ, { eval: true, workerData: ["C:\\", process.cwd()] });
  let left = 2;
  w.on("message", () => { if (--left === 0) void w.terminate(); });
  w.once("error", (e) => console.log("worker error", String(e)));
  w.once("exit", done);
});
app.whenReady().then(async () => {
  console.log(JSON.stringify({ electron: process.versions.electron, node: process.versions.node, arch: process.arch }));
  const began = Date.now();
  for (let n = 0; n <= total; n++) {
    if (n % step === 0) hold(n);
    if (n < total) await one();
  }
  console.log(JSON.stringify({ done: total, seconds: Math.round((Date.now() - began) / 1000) }));
  app.exit(0);
});
