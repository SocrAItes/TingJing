param(
  [int]$ServerPort = 4173,
  [int]$DebugPort = 9231,
  [string]$ChromePath = "",
  [switch]$UseExistingChrome,
  [switch]$KeepOpen
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$baseUrl = "http://127.0.0.1:$ServerPort/"
$debugUrl = "http://127.0.0.1:$DebugPort/json"
$serverProcess = $null
$chromeProcess = $null
$socket = $null
$tempProfile = $null

function Find-BrowserPath {
  param([string]$PreferredPath)
  if ($PreferredPath -and (Test-Path -LiteralPath $PreferredPath)) {
    return $PreferredPath
  }
  $candidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:LocalAppData\Microsoft\Edge\Application\msedge.exe"
  )
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) {
      return $candidate
    }
  }
  throw "Cannot find Chrome or Edge. Pass -ChromePath with a full browser executable path."
}

function Wait-Http {
  param([string]$Uri, [int]$TimeoutMs = 15000)
  $start = Get-Date
  while (((Get-Date) - $start).TotalMilliseconds -lt $TimeoutMs) {
    try {
      return Invoke-RestMethod -Uri $Uri -TimeoutSec 2
    } catch {
      Start-Sleep -Milliseconds 250
    }
  }
  throw "Timed out waiting for $Uri"
}

function Cleanup {
  if ($socket) {
    try { $socket.Dispose() } catch {}
  }
  if ($chromeProcess -and -not $KeepOpen) {
    try {
      if (-not $chromeProcess.HasExited) {
        Stop-Process -Id $chromeProcess.Id -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  }
  if ($serverProcess) {
    try {
      if (-not $serverProcess.HasExited) {
        Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  }
}

try {
  Set-Location $repoRoot

  $serverArgs = @("scripts\serve-static.mjs", "--port", "$ServerPort", "--host", "127.0.0.1")
  $serverProcess = Start-Process -FilePath "node" -ArgumentList $serverArgs -PassThru -WindowStyle Hidden
  Wait-Http -Uri $baseUrl -TimeoutMs 15000 | Out-Null

  if (-not $UseExistingChrome) {
    $browserPath = Find-BrowserPath -PreferredPath $ChromePath
    $tempProfile = Join-Path $repoRoot ("artifacts\chrome-profile-v1.2.2-" + [Guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tempProfile -Force | Out-Null
    $chromeArgs = @(
      "--remote-debugging-port=$DebugPort",
      "--remote-allow-origins=*",
      "--user-data-dir=$tempProfile",
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-extensions",
      "--new-window",
      $baseUrl
    )
    $chromeProcess = Start-Process -FilePath $browserPath -ArgumentList $chromeArgs -PassThru
  }

  $targets = Wait-Http -Uri $debugUrl -TimeoutMs 20000
  $target = $targets | Where-Object { $_.type -eq "page" } | Select-Object -First 1
  if (-not $target) {
    throw "No Chrome page target found at $debugUrl"
  }

  $script:nextId = 0
  $script:events = @()
  $socket = [System.Net.WebSockets.ClientWebSocket]::new()
  $socket.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()

  function Send-Cdp {
    param([string]$Method, [hashtable]$Params = @{})
    $script:nextId += 1
    $payload = @{ id = $script:nextId; method = $Method; params = $Params } | ConvertTo-Json -Depth 50 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
    $socket.SendAsync([ArraySegment[byte]]::new($bytes), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait()
    return $script:nextId
  }

  function Receive-Cdp {
    param([int]$ExpectedId)
    while ($true) {
      $buffer = New-Object byte[] 1048576
      $segment = [ArraySegment[byte]]::new($buffer)
      $builder = New-Object System.Text.StringBuilder
      do {
        $result = $socket.ReceiveAsync($segment, [Threading.CancellationToken]::None).Result
        if ($result.Count -gt 0) {
          [void]$builder.Append([Text.Encoding]::UTF8.GetString($buffer, 0, $result.Count))
        }
      } while (-not $result.EndOfMessage)
      $message = $builder.ToString() | ConvertFrom-Json
      if ($message.id -eq $ExpectedId) {
        if ($message.error) { throw ($message.error | ConvertTo-Json -Depth 20) }
        return $message.result
      }
      if ($message.method -eq "Runtime.consoleAPICalled" -and ($message.params.type -eq "error" -or $message.params.type -eq "assert")) {
        $script:events += $message
      }
      if ($message.method -eq "Runtime.exceptionThrown") {
        $script:events += $message
      }
    }
  }

  function Invoke-Cdp {
    param([string]$Method, [hashtable]$Params = @{})
    $id = Send-Cdp -Method $Method -Params $Params
    return Receive-Cdp -ExpectedId $id
  }

  function Eval-Page {
    param([string]$Expression)
    $result = Invoke-Cdp -Method "Runtime.evaluate" -Params @{
      expression = $Expression; awaitPromise = $true; returnByValue = $true
    }
    if ($result.exceptionDetails) { throw ($result.exceptionDetails | ConvertTo-Json -Depth 20) }
    return $result.result.value
  }

  function Wait-For {
    param([string]$Expression, [int]$TimeoutMs = 12000)
    $start = Get-Date
    while (((Get-Date) - $start).TotalMilliseconds -lt $TimeoutMs) {
      try {
        if (Eval-Page -Expression $Expression) { return }
      } catch {}
      Start-Sleep -Milliseconds 120
    }
    throw "Timed out waiting for $Expression (timeout ${TimeoutMs}ms)"
  }

  function Get-Diagnostics {
    return Eval-Page "Object.assign({}, document.querySelector('#simulation-diagnostics').dataset)"
  }

  function Wait-Sim-Done {
    param([int]$TimeoutMs = 180000)
    Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status !== "running"' $TimeoutMs
    Wait-For '!document.querySelector("#run-simulation-button").disabled' 5000
  }

  function Assert-No-ConsoleErrors {
    param([string]$Label)
    if ($script:events.Count -ne 0) {
      throw "$Label : $($script:events.Count) console errors"
    }
  }

  function Set-SimulationMode {
    param([string]$ForceMode, [string]$CacheMode)
    Eval-Page "window.__TINGJING_FORCE_SIMULATION_MODE = '$ForceMode'; window.__TINGJING_SIMULATION_CACHE_MODE = '$CacheMode';" | Out-Null
  }

  function Run-Sim-Assert {
    param([int]$Trials, [string]$ExpectedMode, [string]$ExpectedCacheHit, [string]$Label, [int]$TimeoutMs = 180000)
    $script:events = @()
    Eval-Page "document.querySelector('#simulation-trials').value = '$Trials'; document.querySelector('#run-simulation-button').click();" | Out-Null
    $simStart = Get-Date
    Wait-Sim-Done $TimeoutMs
    $simMs = [int]((Get-Date) - $simStart).TotalMilliseconds

    $diag = Get-Diagnostics
    $runDisabled = Eval-Page 'document.querySelector("#run-simulation-button").disabled'
    if ($diag.status -ne "completed") { throw "$Label : expected status=completed, got $($diag.status)" }
    if ($diag.executionMode -ne $ExpectedMode) { throw "$Label : expected executionMode=$ExpectedMode, got $($diag.executionMode)" }
    if ($diag.cacheHit -ne $ExpectedCacheHit) { throw "$Label : expected cacheHit=$ExpectedCacheHit, got $($diag.cacheHit)" }
    if ($diag.percent -ne "100") { throw "$Label : expected percent=100, got $($diag.percent)" }
    if ($runDisabled -ne $false) { throw "$Label : run button still disabled" }
    Assert-No-ConsoleErrors $Label

    return @{
      label = $Label
      trials = $Trials
      mode = $diag.executionMode
      elapsedMs = $simMs
      durationMs = $diag.durationMs
      tps = $diag.trialsPerSecond
      cacheHit = $diag.cacheHit
    }
  }

  Invoke-Cdp -Method "Runtime.enable" | Out-Null
  Invoke-Cdp -Method "Log.enable" | Out-Null
  Invoke-Cdp -Method "Page.enable" | Out-Null

  Invoke-Cdp -Method "Page.navigate" -Params @{ url = $baseUrl } | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#calculate-button")'
  Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#calculate-button")'

  Eval-Page '([0,1,2,9,10,11,18,19,20,27,27,31,31,13]).forEach(id => document.querySelector("[data-tile-id=\"" + id + "\"]").click())' | Out-Null
  Eval-Page 'document.querySelector("#calculate-button").click()' | Out-Null
  Wait-For 'document.querySelector("#candidate-body tr") && document.querySelector("#user-discard-select option")'
  $oldFlow = Eval-Page 'document.querySelector("#candidate-body").textContent.length > 20 && document.querySelector("#route-grid").children.length >= 4'

  Set-SimulationMode "worker" "bypass"
  $worker1k = Run-Sim-Assert -Trials 1000 -ExpectedMode "worker" -ExpectedCacheHit "false" -Label "Worker forced 1000"

  Set-SimulationMode "fallback" "bypass"
  $fallback1k = Run-Sim-Assert -Trials 1000 -ExpectedMode "fallback" -ExpectedCacheHit "false" -Label "Fallback forced 1000"

  Set-SimulationMode "auto" "auto"
  $autoFirst = Run-Sim-Assert -Trials 200 -ExpectedMode "worker" -ExpectedCacheHit "false" -Label "Auto first 200"
  $cacheHit = Run-Sim-Assert -Trials 200 -ExpectedMode "cache" -ExpectedCacheHit "true" -Label "Auto cache 200" -TimeoutMs 10000

  Set-SimulationMode "worker" "bypass"
  $script:events = @()
  Eval-Page 'document.querySelector("#simulation-trials").value = "3000"; document.querySelector("#run-simulation-button").click();' | Out-Null
  Wait-For 'Number(document.querySelector("#simulation-diagnostics").dataset.completedTrials || 0) > 0 || Number(document.querySelector("#simulation-diagnostics").dataset.percent || 0) > 0' 30000
  $requestBeforeCancel = Eval-Page 'document.querySelector("#simulation-diagnostics").dataset.requestId'
  Eval-Page 'document.querySelector("#cancel-simulation-button").click();' | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "cancelled"' 10000
  Start-Sleep -Milliseconds 600
  $cancelDiag = Get-Diagnostics
  $cancelRunDisabled = Eval-Page 'document.querySelector("#run-simulation-button").disabled'
  if ($cancelDiag.status -ne "cancelled") { throw "Cancel: expected status=cancelled, got $($cancelDiag.status)" }
  if ($cancelDiag.requestId -ne $requestBeforeCancel) { throw "Cancel: requestId changed unexpectedly" }
  if ($cancelRunDisabled -ne $false) { throw "Cancel: run button still disabled" }
  Assert-No-ConsoleErrors "Cancel"

  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'
  if (-not $desktopNoOverflow) { throw "Desktop body has horizontal overflow" }

  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{
    width = 390; height = 1200; deviceScaleFactor = 1; mobile = $true
  } | Out-Null
  Start-Sleep -Milliseconds 300
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'
  if (-not $mobileNoOverflow) { throw "390px body has horizontal overflow" }

  $shot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshot = Join-Path $repoRoot "artifacts\tingjing-v1.2.2-worker-validation.png"
  [IO.Directory]::CreateDirectory((Split-Path $screenshot)) | Out-Null
  [IO.File]::WriteAllBytes($screenshot, [Convert]::FromBase64String($shot.data))

  $summary = [ordered]@{
    oldFlow = $oldFlow
    worker1000ms = $worker1k.elapsedMs
    worker1000tps = $worker1k.tps
    fallback1000ms = $fallback1k.elapsedMs
    fallback1000tps = $fallback1k.tps
    autoFirstMode = $autoFirst.mode
    cacheHitMode = $cacheHit.mode
    cacheHitDurationMs = $cacheHit.durationMs
    cancelStatus = $cancelDiag.status
    cancelMode = $cancelDiag.executionMode
    desktopNoOverflow = $desktopNoOverflow
    mobileNoOverflow = $mobileNoOverflow
    screenshot = $screenshot
    consoleErrorCount = $script:events.Count
    serverPort = $ServerPort
    debugPort = $DebugPort
    useExistingChrome = [bool]$UseExistingChrome
  }
  $summary | ConvertTo-Json -Depth 10
} finally {
  Cleanup
}
