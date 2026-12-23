<#
hearthwild-busy-beacon.ps1 - tells AURIX when Unreal or the game is open on this PC, so AURIX holds its heavy Hearthwild jobs.

Every 30 seconds it writes a small JSON file:  {"ts": <unix seconds>, "running": ["UnrealEditor", ...], "gpu_util": 42}
"running" lists only these process names: UnrealEditor*, UE4Editor*, UE5Editor*, Hearthwild*, ShaderCompileWorker. Nothing else
about the PC is written. AURIX reads the file through the shared staging folder (AURIX_HEARTHWILD_BEACON on the Tower).
If the file goes stale (PC off or asleep), AURIX treats the PC as free.

Run it once by hand to test:
    powershell -ExecutionPolicy Bypass -File .\hearthwild-busy-beacon.ps1 -Out "E:\Aurix\deliveries\aurix\_pc_status.json" -Once
To keep it running, add a Task Scheduler task "At log on" with the same command without -Once.
This script reads process names and (if present) nvidia-smi's utilisation; it changes nothing on the PC.
#>
param(
    [Parameter(Mandatory = $true)][string]$Out,
    [int]$EverySeconds = 30,
    [switch]$Once
)

$patterns = '^(UnrealEditor.*|UE4Editor.*|UE5Editor.*|Hearthwild.*|ShaderCompileWorker)$'

function Write-Beacon {
    $names = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match $patterns } |
               Select-Object -ExpandProperty ProcessName -Unique)
    $util = $null
    $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if ($smi) {
        try { $util = [int]((& $smi.Source --query-gpu=utilization.gpu --format=csv,noheader,nounits | Select-Object -First 1).Trim()) } catch { $util = $null }
    }
    $obj = [ordered]@{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); running = $names; gpu_util = $util }
    $dir = Split-Path -Parent $Out
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $tmp = "$Out.tmp"
    ($obj | ConvertTo-Json -Compress) | Set-Content -Path $tmp -Encoding UTF8
    Move-Item -Path $tmp -Destination $Out -Force
}

do {
    try { Write-Beacon } catch { Write-Warning $_ }
    if ($Once) { break }
    Start-Sleep -Seconds $EverySeconds
} while ($true)
