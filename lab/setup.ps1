param([string]$Version, [string]$Patch = 'no')
$Sha = @{
  '0.8.19' = '21cfe79b4ced1d25dab9eecbda7b330c791676bc3eb7d9aa4f37d590629c0a41'
  '0.8.21' = '2815d2a7313d4a06143556a34c8b008eca7970a504f41a09ad5f2122c9f31083'
  '0.8.22-alpha.268' = '319bd898d4e9b8d53b4f847581f5888f0ef4d6768c4c50628716a66715425812'
  '0.8.23' = 'db4cccfe6cb493285b68b1ae405d080888c509a0913a352a865db9d829069148'
  '0.8.24-alpha.298' = '88925d3f6af209a1dd52110f5b07497801ea54127e4bd45aa1a36ff24739fd14'
}[$Version]
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force C:\lab\app, C:\lab\evidence, C:\lab\hook | Out-Null
# No model service, update feed or push relay is reached from the lab.
$block = 'openrouter.ai','claude.com','api.anthropic.com','claude.ai','console.anthropic.com','platform.claude.com','api.openai.com','chatgpt.com','auth.openai.com','api.x.ai','accounts.x.ai','statsig.anthropic.com'
Add-Content C:\Windows\System32\drivers\etc\hosts ("`r`n" + (($block | ForEach-Object { "0.0.0.0 $_" }) -join "`r`n"))
curl.exe -sSfL --retry 4 -o C:\lab\app.zip "https://github.com/infinitary-labs/infinitary-apps/releases/download/v$Version/Infinitary-$Version-windows-x64.zip"
$got = (Get-FileHash C:\lab\app.zip -Algorithm SHA256).Hash.ToLower()
if ($got -ne $Sha) { throw "checksum $got is not $Sha" }
tar.exe -xf C:\lab\app.zip -C C:\lab\app
$exe = Get-ChildItem C:\lab\app -Recurse -Filter Infinitary.exe | Select-Object -First 1
"exe $($exe.FullName)"
if ($Patch -eq 'yes') {
  $ErrorActionPreference = 'Continue'
  npx --yes @electron/fuses write --app $exe.FullName OnlyLoadAppFromAsar=off EnableEmbeddedAsarIntegrityValidation=off
  $res = Join-Path $exe.DirectoryName 'resources'
  npx --yes @electron/asar extract "$res\app.asar" "$res\app"
  Rename-Item "$res\app.asar" app.asar.kept
  if (Test-Path "$res\app.asar.unpacked") { Copy-Item "$res\app.asar.unpacked\*" "$res\app" -Recurse -Force }
  $main = (Get-Content "$res\app\package.json" -Raw | ConvertFrom-Json).main
  $entry = Join-Path "$res\app" $main
  Copy-Item "$PSScriptRoot\hook.mjs" (Join-Path (Split-Path $entry) 'lab-hook.mjs')
  $text = [IO.File]::ReadAllText($entry)
  [IO.File]::WriteAllText($entry, "import './lab-hook.mjs';`n" + $text)
  "patched $entry"
}
# The hosted machine puts PowerShell 7's module folders first for every program, which an ordinary PC does not.
$modules = 'C:\Program Files\WindowsPowerShell\Modules;C:\Windows\system32\WindowsPowerShell\v1.0\Modules'
"module path was: $([Environment]::GetEnvironmentVariable('PSModulePath','Machine')) | user: $([Environment]::GetEnvironmentVariable('PSModulePath','User'))"
[Environment]::SetEnvironmentVariable('PSModulePath', $modules, 'Machine')
[Environment]::SetEnvironmentVariable('PSModulePath', $null, 'User')
"PSModulePath=$modules" | Out-File $env:GITHUB_ENV -Append -Encoding utf8
# The machine's account is Windows' built-in Administrator, which older versions do not know by its short name.
# The folder is therefore the administrators' own, with no entry for anyone else.
$data = Join-Path $env:APPDATA 'infinitary'
New-Item -ItemType Directory -Force $data | Out-Null
icacls $data /setowner '*S-1-5-32-544' /Q
icacls $data /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' /Q
icacls $data /remove:g "$env:USERNAME" /Q
"UAC $((Get-ItemProperty HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System).EnableLUA) owner $((Get-Acl $data).Owner) sddl $((Get-Acl $data).Sddl)"
"APP_EXE=$($exe.FullName)" | Out-File $env:GITHUB_ENV -Append -Encoding utf8
"EVIDENCE=C:\lab\evidence" | Out-File $env:GITHUB_ENV -Append -Encoding utf8
if ($env:LAB_FAST) { [IO.File]::WriteAllText('C:\lab\hook\fast.txt', $env:LAB_FAST) }
$os = Get-CimInstance Win32_OperatingSystem; "Windows $($os.Version) memory $([math]::Round($os.TotalVisibleMemorySize/1MB,1)) GB commit limit $([math]::Round($os.TotalVirtualMemorySize/1MB,1)) GB session $((Get-Process -Id $PID).SessionId)"
