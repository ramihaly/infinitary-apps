# Signs a second, throwaway account in to a session of its own, starts the background run there and signs it out.
$ErrorActionPreference = 'Continue'
$out = 'C:\lab\evidence'; $who = 'labuser'; $exe = $env:APP_EXE; $task = 'com.getinfinitary.infinitary.run'
function Say($text) { $line = "$(Get-Date -Format 'HH:mm:ss.fff') $text"; Write-Host $line; Add-Content "$out\signout.txt" $line }
$pass = 'L@b' + [guid]::NewGuid().ToString('N').Substring(0, 20)
Write-Host "::add-mask::$pass"
New-LocalUser $who -Password (ConvertTo-SecureString $pass -AsPlainText -Force) -PasswordNeverExpires | Out-Null
Add-LocalGroupMember 'Remote Desktop Users' $who; Add-LocalGroupMember 'Users' $who -ErrorAction SilentlyContinue
Set-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server' fDenyTSConnections 0
Set-ItemProperty 'HKLM:\System\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' UserAuthentication 0
Start-Service TermService -ErrorAction SilentlyContinue
New-Item 'HKCU:\Software\Microsoft\Terminal Server Client' -Force | Out-Null
Set-ItemProperty 'HKCU:\Software\Microsoft\Terminal Server Client' AuthenticationLevelOverride 0 -Type DWord
function SignIn { cmdkey "/generic:TERMSRV/127.0.0.2" "/user:$env:COMPUTERNAME\$who" "/pass:$pass" | Out-Null; Start-Process mstsc '/v:127.0.0.2'
  for ($i = 0; $i -lt 45; $i++) { $id = Session; if ($id) { return $id }; Start-Sleep 2 }; Say "no session: $((quser 2>&1) -join ' / ')"; return $null }
function Session { $row = (quser 2>$null | Select-String $who); if ($row -and "$row" -match "$who\s+(?:\S+\s+)?(\d+)\s+(\w+)") { return $Matches[1] }; return $null }
function Read-State($label) { New-Item -ItemType Directory -Force "$out\$label" | Out-Null; robocopy "C:\Users\$who\AppData\Roaming\infinitary" "$out\$label" 'run*.json' /B /R:0 /W:0 | Out-Null
  $i = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue; $f = $i | Get-ScheduledTaskInfo
  Say "$label task $($i.State) result 0x$('{0:X}' -f $f.LastTaskResult) last run $($f.LastRunTime) files $((Get-ChildItem "$out\$label" | ForEach-Object Name) -join ',') stop $(Get-Content "$out\$label\run-last-stop.json" -Raw -ErrorAction SilentlyContinue)" }
function Run-Of($label) { Read-State $label; try { return (Get-Content "$out\$label\run.json" -Raw | ConvertFrom-Json).pid } catch { return $null } }
$id = SignIn; Say "session $id : $((quser 2>&1) -join ' / ')"
if (-not $id) { exit 1 }
Start-Sleep 15
$action = New-ScheduledTaskAction -Execute $exe -Argument 'start-at-boot'
Register-ScheduledTask -TaskName lab-start -Action $action -Principal (New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\$who" -LogonType Interactive) -Force | Out-Null
Start-ScheduledTask lab-start
$run = $null; for ($i = 0; $i -lt 40 -and -not $run; $i++) { Start-Sleep 3; $run = (Get-CimInstance Win32_Process -Filter "Name='Infinitary.exe' AND SessionId=$id" | Where-Object { $_.CommandLine -match ' run --agent' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1).ProcessId }
Say "run $run"
if (-not $run) { Read-State 'never'; Say "$((Get-ScheduledTaskInfo lab-start).LastTaskResult)"; exit 1 }
Start-Sleep 20
Read-State 'started'
$p = Get-Process -Id $run; $null = $p.Handle
# The screen left: the session is disconnected, not signed out.
tsdiscon $id; Start-Sleep 20; Say "left the screen: run ended $($p.HasExited) : $((quser 2>&1) -join ' / ')"
$since = Get-Date
logoff $id
$ended = $p.WaitForExit(120000); $code = $p.ExitCode
Say "sign-out: run ended $ended after $([math]::Round(((Get-Date) - $since).TotalSeconds,1)) s exit 0x$('{0:X8}' -f $code)"
Start-Sleep 15
Read-State 'signed-out'
Get-WinEvent -FilterHashtable @{LogName='Application','System'; StartTime=$since} -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Infinitary|logoff|sign' } | Select-Object -First 8 | ForEach-Object { Say "event $($_.ProviderName) $($_.Id) $(($_.Message -replace '\s+',' ').Substring(0,[math]::Min(160,($_.Message -replace '\s+',' ').Length)))" }
Start-Sleep 60; Read-State 'a-minute-later'
$id = SignIn; Say "signed in again: session $id"
Start-Sleep 45; Read-State 'signed-in-again'
logoff $id
cmdkey /delete:TERMSRV/127.0.0.2 | Out-Null
Remove-LocalUser $who
exit 0
