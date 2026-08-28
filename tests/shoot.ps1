# Renders harness screenshots with headless Chrome.
# Requires the harness server:  node tests/server.js 8231
#
#   powershell -File tests/shoot.ps1 -Docs    # the set the README links to
#   powershell -File tests/shoot.ps1          # full page at each review width
#   powershell -File tests/shoot.ps1 -Mini    # the mini tiles on their own
#
# The page's own `w` parameter sets the card width; the capture window is only
# a crop, because headless Chrome does not lay out at --window-size reliably.
# Heights come from measuring the harness first - see tests/README.md.
param([switch]$Docs, [switch]$Mini)

$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) { $chrome = "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe" }
if (-not (Test-Path $chrome)) { throw "Chrome not found" }

$root = Split-Path -Parent $PSScriptRoot
$base = "http://localhost:8231/tests/harness.html?shot=1"
$outDir = Join-Path $root "screenshots"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

if ($Docs) {
  $dsf = 2
  $shots = @(
    @{ out = "screenshots/summary-and-attention.png"; win = "1016,380"; q = "w=1000&sections=summary,attention" },
    @{ out = "screenshots/tablets.png";               win = "784,210";  q = "w=768&sections=tablets" },
    @{ out = "screenshots/by-area.png";               win = "1016,350"; q = "w=1000&sections=areas" },
    @{ out = "screenshots/all-batteries.png";         win = "1016,455"; q = "w=1000&sections=all" },
    @{ out = "screenshots/mini-cards.png";            win = "464,90";   q = "mini=1&w=220" },
    @{ out = "screenshots/mini-cards-widths.png";     win = "640,560";  q = "mini=1&w=120,150,180,220,300" },
    @{ out = "screenshots/mobile.png";                win = "390,1025"; q = "w=374&sections=summary,attention,tablets" },
    @{ out = "screenshots/light-theme.png";           win = "1016,380"; q = "w=1000&theme=light&sections=summary,attention" }
  )
} elseif ($Mini) {
  $dsf = 2
  $shots = @(
    @{ out = "screenshots/mini-pair-120.png"; win = "264,90"; q = "mini=1&w=120" },
    @{ out = "screenshots/mini-pair-180.png"; win = "384,90"; q = "mini=1&w=180" },
    @{ out = "screenshots/mini-pair-300.png"; win = "624,90"; q = "mini=1&w=300" },
    @{ out = "screenshots/mini-zero-shown.png"; win = "464,90"; q = "mini=1&zero=show&w=220&demo=" },
    @{ out = "screenshots/mini-light.png"; win = "464,90"; q = "mini=1&w=220&theme=light" }
  )
} else {
  $dsf = 1
  $shots = @(
    @{ out = "screenshots/full-304.png";  win = "320,2500"; q = "w=304" },
    @{ out = "screenshots/full-374.png";  win = "390,2520"; q = "w=374" },
    @{ out = "screenshots/full-500.png";  win = "516,2330"; q = "w=500" },
    @{ out = "screenshots/full-768.png";  win = "784,1480"; q = "w=768" },
    @{ out = "screenshots/full-1000.png"; win = "1016,1390"; q = "w=1000" },
    @{ out = "screenshots/full-1280.png"; win = "1296,1160"; q = "w=1280" }
  )
}

foreach ($s in $shots) {
  $target = Join-Path $root $s.out
  # A failed capture leaves the previous PNG in place and reads as success.
  if (Test-Path $target) { Remove-Item $target -Force }
  & $chrome --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=$dsf `
    --virtual-time-budget=4000 --screenshot="$target" `
    --window-size="$($s.win)" "$base&$($s.q)" 2>$null | Out-Null

  if (Test-Path $target) {
    $b = [IO.File]::ReadAllBytes($target)
    $w = [BitConverter]::ToUInt32(($b[19..16]), 0)
    $h = [BitConverter]::ToUInt32(($b[23..20]), 0)
    Write-Output ("{0,-40} {1,5}x{2,-6} {3,7} KB" -f $s.out, $w, $h, [math]::Round($b.Length / 1KB, 1))
  } else {
    Write-Output ("{0,-40} FAILED" -f $s.out)
  }
}
