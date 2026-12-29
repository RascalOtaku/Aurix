<#
hearthwild-pc-setup.ps1 - one-time PC setup for AURIX's Hearthwild lane (docs/HEARTHWILD.md). Safe to run again.

  powershell -ExecutionPolicy Bypass -File .\hearthwild-pc-setup.ps1 [-GamingDir <synced gaming folder>] [-Deliveries E:\Aurix\deliveries]

1. Finds the brain's gaming\ folder that Syncthing shares with the Tower (from Syncthing's config, or -GamingDir).
2. Makes gaming\hearthwild\ there: that is AURIX's staging folder, and the Tower sees it at /aurix/gaming/hearthwild.
3. Links it into the crew's deliveries folder as <Deliveries>\aurix (a directory junction), so UE-01 finds AURIX's work with the rest.
4. Installs the busy beacon (hearthwild-busy-beacon.ps1) as a log-on task for this user, writing gaming\hearthwild\_pc_status.json,
   and runs it once. It only reports whether Unreal or Hearthwild is running and the GPU load.
It changes nothing in the Unreal project or the gift build.
#>
param(
    [string]$GamingDir = "",
    [string]$Deliveries = "E:\Aurix\deliveries",
    [string]$BeaconUrl = "https://raw.githubusercontent.com/rascalotaku/aurix/main/scripts/windows/hearthwild-busy-beacon.ps1"
)
$ErrorActionPreference = "Stop"
function Say($m) { Write-Host $m }

if (-not $GamingDir) {
    $cfgs = @("$env:LOCALAPPDATA\Syncthing\config.xml", "$env:APPDATA\Syncthing\config.xml", "$env:USERPROFILE\.config\syncthing\config.xml")
    foreach ($c in $cfgs) {
        if (-not (Test-Path $c)) { continue }
        try { [xml]$x = Get-Content $c -Raw } catch { continue }
        foreach ($f in $x.configuration.folder) {
            $p = [Environment]::ExpandEnvironmentVariables([string]$f.path)
            foreach ($cand in @($p, (Join-Path $p "gaming"))) {
                if ((Split-Path $cand -Leaf) -eq "gaming" -and (Test-Path $cand -PathType Container)) { $GamingDir = $cand; break }
            }
            if ($GamingDir) { break }
        }
        if ($GamingDir) { break }
    }
}
if (-not $GamingDir -or -not (Test-Path $GamingDir -PathType Container)) {
    Say "NO-GO: could not find the gaming folder Syncthing shares with the Tower. Run again with -GamingDir <path to it>."
    exit 1
}
Say "Synced gaming folder: $GamingDir"

$staging = Join-Path $GamingDir "hearthwild"
New-Item -ItemType Directory -Force -Path $staging, (Join-Path $staging "_for_crew") | Out-Null
Say "Staging: $staging"

if (Test-Path $Deliveries -PathType Container) {
    $link = Join-Path $Deliveries "aurix"
    if (Test-Path $link) { Say "Kept the existing $link" }
    else { New-Item -ItemType Junction -Path $link -Target $staging | Out-Null; Say "Linked $link -> $staging" }
} else {
    Say "WARN: $Deliveries is missing, so no link was made. UE-01 can read AURIX's work at $staging."
}

$home_ = Join-Path $env:LOCALAPPDATA "AURIX"
New-Item -ItemType Directory -Force -Path $home_ | Out-Null
$beacon = Join-Path $home_ "hearthwild-busy-beacon.ps1"
$local = Join-Path $PSScriptRoot "hearthwild-busy-beacon.ps1"
if ($PSScriptRoot -and (Test-Path $local)) { Copy-Item $local $beacon -Force }
else { Invoke-WebRequest -UseBasicParsing -Uri $BeaconUrl -OutFile $beacon }
$out = Join-Path $staging "_pc_status.json"

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$beacon`" -Out `"$out`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 0)
Register-ScheduledTask -TaskName "AURIX Hearthwild beacon" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName "AURIX Hearthwild beacon"
Start-Sleep -Seconds 3
& powershell -NoProfile -ExecutionPolicy Bypass -File $beacon -Out $out -Once
if (Test-Path $out) { Say "Beacon: $(Get-Content $out -Raw)" } else { Say "WARN: the beacon did not write $out" }
Say "GO: Hearthwild lane set up on the PC."
