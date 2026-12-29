import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export const TASK = "com.getinfinitary.infinitary.run";
export const DATA = join(process.env.APPDATA, "infinitary");
export const EXE = process.env.APP_EXE ?? "C:\\lab\\app\\Infinitary.exe";
export const OUT = process.env.EVIDENCE ?? "C:\\lab\\evidence";
mkdirSync(OUT, { recursive: true });
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const log = (line) => { const text = `${new Date().toISOString().slice(11, 23)} ${line}`; console.log(text); appendFileSync(join(OUT, "log.txt"), text + "\n"); };
export const ps = (script, timeout = 60_000) => {
  const { PSModulePath: _drop, ...env } = process.env;
  const run = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", timeout, env, maxBuffer: 64 << 20 });
  return `${run.stdout ?? ""}${run.stderr ? `\n[stderr] ${run.stderr.slice(0, 800)}` : ""}`.trim();
};
export const cmd = (exe, args, timeout = 60_000) => {
  const run = spawnSync(exe, args, { encoding: "utf8", timeout });
  return { code: run.status, out: `${run.stdout ?? ""}${run.stderr ?? ""}`.trim() };
};
export const json = (name) => { try { return JSON.parse(readFileSync(join(DATA, name), "utf8")); } catch { return null; } };
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
/** Task Scheduler's own answer: state, last result, and its run count's times. */
export const task = () => {
  const text = ps(`$t=Get-ScheduledTask -TaskName '${TASK}' -ErrorAction SilentlyContinue; if($t){$i=$t|Get-ScheduledTaskInfo; "$($t.State)|$($i.LastTaskResult)|0x$('{0:X}' -f $i.LastTaskResult)|$($i.LastRunTime.ToString('o'))"}else{'none'}`);
  const [state, result, hex, at] = text.split("|");
  return { state, result, hex, at };
};
export const sample = (pid) => {
  const text = ps(`$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){"$($p.HandleCount) $($p.Threads.Count) $($p.PrivateMemorySize64) $($p.WorkingSet64) $($p.VirtualMemorySize64) $($p.NonpagedSystemMemorySize64) $([math]::Round($p.TotalProcessorTime.TotalSeconds,1))"}`);
  const [handles, threads, priv, working, virtual, nonpaged, cpu] = text.split(/\s+/).map(Number);
  return { at: new Date().toISOString(), pid, handles, threads, privateMB: +(priv / 1048576).toFixed(1), workingMB: +(working / 1048576).toFixed(1), virtualGB: +(virtual / 2 ** 30).toFixed(2), nonpagedKB: Math.round(nonpaged / 1024), cpu };
};
export const events = (since, who = "Infinitary") => ps(`Get-WinEvent -FilterHashtable @{LogName='Application','System'; StartTime=[DateTime]'${since}'} -ErrorAction SilentlyContinue | Where-Object { $_.Message -match '${who}' -or $_.ProviderName -match 'Application Error|Windows Error|Resource-Exhaustion|Application Popup|User32|RestartManager' } | Select-Object -First 12 | ForEach-Object { "$($_.TimeCreated.ToString('HH:mm:ss')) $($_.LogName)/$($_.ProviderName) $($_.Id): $(($_.Message -replace '\\s+',' ').Substring(0,[math]::Min(260,($_.Message -replace '\\s+',' ').Length)))" }`, 90_000);
const files = (dir) => existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = join(e.parentPath, e.name); return { file: p.slice(dir.length + 1), bytes: statSync(p).size }; }) : null;
export const crashpad = () => files(join(DATA, "Crashpad"))?.filter((f) => f.file.endsWith(".dmp")) ?? null;
export const wer = (who = "infinitary") => ["C:\\ProgramData\\Microsoft\\Windows\\WER\\ReportQueue", "C:\\ProgramData\\Microsoft\\Windows\\WER\\ReportArchive"].flatMap((d) => existsSync(d) ? readdirSync(d).filter((n) => n.toLowerCase().includes(who)) : []);
export const processes = () => ps(`Get-CimInstance Win32_Process -Filter "Name='Infinitary.exe'" | ForEach-Object { "$($_.ProcessId) <- $($_.ParentProcessId) s$($_.SessionId) $(($_.CommandLine -replace '^.*Infinitary.exe\\"?','').Trim().Substring(0,[math]::Min(110,($_.CommandLine -replace '^.*Infinitary.exe\\"?','').Trim().Length)))" }`);
/** Starts the run as the window or the boot command does, through the real Task Scheduler, and waits until it holds the folder. */
export const startRun = async (first) => {
  const before = json("run.json")?.pid;
  const failed = json("run-last-stop.json")?.stoppedAt;
  if (first) log(`start-at-boot: ${JSON.stringify(cmd(EXE, ["start-at-boot"], 90_000))}`);
  else log(`schtasks /Run: ${JSON.stringify(cmd("schtasks", ["/Run", "/TN", TASK]))}`);
  for (let i = 0; i < 90; i++) {
    const run = json("run.json");
    if (run && run.pid !== before && alive(run.pid) && run.recovers) return run;
    const stop = json("run-last-stop.json");
    if (stop && stop.stoppedAt !== failed && stop.reason === "start-failed") { log(`start failed: ${JSON.stringify(stop.lines)}\n${ps(`(Get-Acl '${DATA}').Sddl`)}`); return null; }
    await wait(1000);
  }
  return json("run.json");
};
export const status = () => cmd(EXE, ["status", "--json"], 40_000);
