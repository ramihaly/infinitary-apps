// Drives each named end of the background run once and records what it leaves behind.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, renameSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alive, cmd, crashpad, DATA, events, EXE, json, log, OUT, processes, ps, sample, startRun, status, TASK, task, wait, wer } from "./lib.mjs";
const only = (process.env.CAUSES ?? "").split(",").filter(Boolean);
const HOOK = "C:\\lab\\hook";
const hook = (word) => writeFileSync(join(HOOK, "do.txt"), word);
const port = (pid) => ps(`(Get-NetTCPConnection -State Listen -OwningProcess ${pid} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort -Unique) -join ','`);
// WM_QUERYENDSESSION then WM_ENDSESSION to every top-level window of a program, as Windows sends them at a sign-out or restart.
const endSession = (pid) => ps(`Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class W { delegate bool P(IntPtr h, IntPtr l); [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
public static List<string> Go(uint want, bool send) { var o = new List<string>(); var all = new List<IntPtr>(); EnumWindows((h,l)=>{ uint p; GetWindowThreadProcessId(h,out p); if(p==want) all.Add(h); return true; }, IntPtr.Zero);
foreach (var h in all) { var s=new StringBuilder(200); GetClassName(h,s,200); string line=s.ToString(); if (send) { IntPtr r; var a=SendMessageTimeout(h,0x11,IntPtr.Zero,(IntPtr)unchecked((int)0x80000000),2,5000,out r); line+=" query="+r; IntPtr q; SendMessageTimeout(h,0x16,(IntPtr)1,(IntPtr)unchecked((int)0x80000000),2,5000,out q); } o.Add(line);} return o; } }
'@; ([W]::Go(${pid}, $true)) -join '; '`);
const causes = {
  "clean-stop": () => writeFileSync(join(DATA, "run-stop.json"), `${JSON.stringify({ at: new Date().toISOString() })}\n`),
  "stop-process": (pid) => ps("Stop-Process -Name Infinitary -Force"),
  "stop-by-port": (pid) => { const p = port(pid).split(",")[0]; return `port ${p}: ${ps(`Get-NetTCPConnection -LocalPort ${p} -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`)}`; },
  "taskkill-force": () => cmd("taskkill", ["/F", "/IM", "Infinitary.exe"]).out,
  "taskkill-polite": () => cmd("taskkill", ["/IM", "Infinitary.exe"]).out,
  "task-end": () => cmd("schtasks", ["/End", "/TN", TASK]).out,
  "register-again": () => JSON.stringify(cmd(EXE, ["start-at-boot"], 60_000)),
  "end-session": (pid) => endSession(pid),
  "program-replaced": () => { const old = `${EXE}.old`; rmSync(old, { force: true }); renameSync(EXE, old); copyFileSync(old, EXE); return "renamed and copied"; },
  // Every thread stopped and let go again: a stand-in for a sleep and a wake.
  "suspend": async (pid) => ps(`Add-Type -Name S -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h); [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);'; $h=(Get-Process -Id ${pid}).Handle; $a=[W.S]::NtSuspendProcess($h); Start-Sleep 40; $b=[W.S]::NtResumeProcess($h); "suspended $a resumed $b"`, 90_000),
  "crash": () => hook("crash"),
  "oom-main": () => hook("oom-main"),
  "oom-worker": () => hook("oom-worker"),
  "oom-native": () => hook("oom-native"),
  "oom-malloc": () => hook("oom-malloc"),
  // The graphics process ended again and again, as a display driver that keeps failing does.
  "gpu-gone": async (pid) => { let n = 0; for (let i = 0; i < 25 && alive(pid); i++) { const out = ps(`Get-CimInstance Win32_Process -Filter "Name='Infinitary.exe' AND ParentProcessId=${pid}" | Where-Object { $_.CommandLine -match 'type=gpu-process' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; 'ended' }`); if (/ended/.test(out)) n++; await wait(700); } return `graphics process ended ${n} times`; },
  "gpu-gone-no-limit": (pid) => causes["gpu-gone"](pid),
  "gpu-gone-inside": (pid) => causes["gpu-gone"](pid),
  // The same task with the repeating trigger the work's own task has, ended three ways.
  "repeat-kill": () => causes["taskkill-force"](),
  "repeat-gpu": (pid) => causes["gpu-gone"](pid),
  "repeat-stop": () => causes["clean-stop"](),
  "commit-busy": async () => { hook("busy"); await wait(4000); return causes["commit-full"](); },
  // Another program takes the memory Windows can still promise, with nothing of it used.
  "commit-full": () => { hog = spawn(process.execPath, ["-e", "const k=[];const t=()=>{for(;;){try{k.push(Buffer.allocUnsafeSlow(256<<20))}catch{break}}for(;;){try{k.push(Buffer.allocUnsafeSlow(4<<20))}catch{break}}setTimeout(t,200)};t();setTimeout(()=>process.exit(0),80000)"], { stdio: "ignore" }); return "memory taken for 80 seconds"; },
};
let hog;
const repeatTask = () => ps(`$x=(Export-ScheduledTask -TaskName '${TASK}'); if($x -notmatch 'PT1M'){ $x=$x -replace '</Triggers>','<TimeTrigger><Repetition><Interval>PT1M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>2000-01-01T00:00:00</StartBoundary><Enabled>true</Enabled></TimeTrigger></Triggers>'; Register-ScheduledTask -TaskName '${TASK}' -Xml $x -Force | Out-Null }; $t=Get-ScheduledTask -TaskName '${TASK}'; "$($t.State) $(($t.Triggers | ForEach-Object { $_.CimClass.CimClassName + ' ' + $_.Repetition.Interval }) -join '; ')"`);
const rows = [];
let first = true;
{
  // A control: another program that fails the same way, to know this machine records crashes at all.
  const since = new Date(Date.now() - 1000).toISOString();
  const old = new Set(wer("powershell"));
  const code = cmd("powershell", ["-NoProfile", "-Command", `Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern void RaiseFailFastException(IntPtr a, IntPtr b, uint c);'; [W.K]::RaiseFailFastException([IntPtr]::Zero,[IntPtr]::Zero,0)`]).code;
  await wait(8000);
  log(`control crash: exit 0x${((code ?? 0) >>> 0).toString(16)} events ${events(since, "powershell")} reports ${wer("powershell").filter((n) => !old.has(n)).length}`);
}
for (const name of only.length ? only : Object.keys(causes)) {
  const kind = name.split("@")[0];
  const cause = causes[kind];
  log(`==== ${name}`);
  const switches = { "gpu-gone-no-limit": "disable-gpu-process-crash-limit", "gpu-gone-inside": "software\nin-process-gpu" }[kind];
  if (switches) { const held = json("run.json"); if (held && alive(held.pid)) { ps("Stop-Process -Name Infinitary -Force"); await wait(3000); } writeFileSync(join(HOOK, "switches.txt"), switches); }
  else rmSync(join(HOOK, "switches.txt"), { force: true });
  let run = json("run.json");
  if (!run || !alive(run.pid) || first) run = await startRun(first);
  first = false;
  if (kind.startsWith("repeat")) log(`repeat trigger: ${repeatTask()}`);
  if (!run || !alive(run.pid)) { rows.push({ name, failed: "no run", task: task(), last: json("run-last-stop.json"), processes: processes() }); log(JSON.stringify(rows.at(-1))); continue; }
  await wait(8000);
  const since = new Date(Date.now() - 1000).toISOString();
  const dumps = new Set((crashpad() ?? []).map((f) => f.file));
  const reports = new Set(wer());
  const before = sample(run.pid);
  const stopBefore = json("run-last-stop.json")?.stoppedAt;
  const at = Date.now();
  const said = await cause(run.pid);
  let gone = null;
  const limit = name.startsWith("oom") ? 240_000 : ["suspend", "register-again", "taskkill-polite", "end-session"].includes(name) ? 30_000 : 95_000;
  while (Date.now() - at < limit) { if (!alive(run.pid)) { gone = +((Date.now() - at) / 1000).toFixed(1); break; } await wait(500); }
  if (kind.startsWith("commit")) { hog?.kill(); }
  await wait(4000);
  const ended = task();
  const last = json("run-last-stop.json");
  const left = json("run.json");
  // Whether anything starts it again by itself, watched for a minute and a half.
  let again = null;
  const watched = ["crash", "clean-stop"].includes(kind) || kind.startsWith("repeat") ? 24 : 2;
  if (gone !== null) for (let i = 0; i < watched && !again; i++) { const next = json("run.json"); if (next && next.pid !== run.pid && alive(next.pid)) again = next; await wait(5000); }
  // A program can stop answering as alive while Windows still lists it: how long it lingers, and whether a forced end clears it.
  let lingers = null;
  if (gone !== null) {
    const listed = () => ps(`Get-CimInstance Win32_Process -Filter "ProcessId=${run.pid} AND Name='Infinitary.exe'" | ForEach-Object { "listed threads $($_.ThreadCount) handles $($_.HandleCount) private $([math]::Round($_.PageFileUsage/1024)) MB" }`);
    const from = Date.now(); let seen = listed();
    if (seen && (!again || again.pid !== run.pid)) {
      const first = seen; while (seen && Date.now() - from < 90_000) { await wait(5000); seen = listed(); }
      lingers = { first, stillAfterS: Math.round((Date.now() - from) / 1000), last: seen || "gone" };
      if (seen) { lingers.window = JSON.stringify(cmd("schtasks", ["/Run", "/TN", TASK])); ps(`Stop-Process -Id ${run.pid} -Force`); await wait(5000); lingers.afterForce = listed() || "gone"; lingers.task = task(); }
      log(`lingers ${JSON.stringify(lingers)}`);
    }
  }
  const row = { name, said, goneAfterS: gone, task: ended, noteLeft: left ? { pid: left.pid, sameRun: left.pid === run.pid } : null, stopRecord: last && last.stoppedAt !== stopBefore ? { reason: last.reason, exitCode: last.exitCode, lines: last.lines } : null, status: status(), events: events(since), wer: wer().filter((n) => !reports.has(n)), crashFiles: (crashpad() ?? []).filter((f) => !dumps.has(f.file)), startedAgain: again ? again.pid : false, lingers, before };
  rows.push(row);
  log(JSON.stringify(row));
  writeFileSync(join(OUT, "ends.json"), JSON.stringify(rows, null, 2));
  if (gone === null) log(`still running: ${JSON.stringify(sample(run.pid))}\n${processes()}`);
}
log("==== done");
for (const row of rows) console.log(`${row.name}\tgone ${row.goneAfterS}s\ttask ${row.task?.state} ${row.task?.hex}\tnote left ${JSON.stringify(row.noteLeft)}\tstop ${JSON.stringify(row.stopRecord)}\tevents ${row.events || "none"}\twer ${row.wer?.length}\tcrash files ${row.crashFiles?.length}\tagain ${row.startedAgain}`);
