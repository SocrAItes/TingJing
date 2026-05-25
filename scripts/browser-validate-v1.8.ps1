param(
  [int]$ServerPort = 4179,
  [int]$DebugPort = 9237,
  [string]$ChromePath = "",
  [switch]$KeepOpen
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$baseUrl = "http://127.0.0.1:$ServerPort/"
$debugUrl = "http://127.0.0.1:$DebugPort/json"
$serverProcess = $null
$chromeProcess = $null
$socket = $null

function Find-BrowserPath {
  param([string]$PreferredPath)
  if ($PreferredPath -and (Test-Path -LiteralPath $PreferredPath)) { return $PreferredPath }
  $candidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:LocalAppData\Microsoft\Edge\Application\msedge.exe"
  )
  foreach ($candidate in $candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
  }
  throw "Cannot find Chrome or Edge. Pass -ChromePath."
}

function Wait-Http {
  param([string]$Uri, [int]$TimeoutMs = 15000)
  $start = Get-Date
  while (((Get-Date) - $start).TotalMilliseconds -lt $TimeoutMs) {
    try { return Invoke-RestMethod -Uri $Uri -TimeoutSec 2 } catch { Start-Sleep -Milliseconds 250 }
  }
  throw "Timed out waiting for $Uri"
}

function Cleanup {
  if ($socket) { try { $socket.Dispose() } catch {} }
  if ($chromeProcess -and -not $KeepOpen) {
    try { if (-not $chromeProcess.HasExited) { Stop-Process -Id $chromeProcess.Id -Force -ErrorAction SilentlyContinue } } catch {}
  }
  if ($serverProcess) {
    try { if (-not $serverProcess.HasExited) { Stop-Process -Id $serverProcess.Id -Force -ErrorAction SilentlyContinue } } catch {}
  }
}

try {
  Set-Location $repoRoot
  New-Item -ItemType Directory -Path (Join-Path $repoRoot "artifacts") -Force | Out-Null
  $serverProcess = Start-Process -FilePath "node" -ArgumentList @("scripts\serve-static.mjs", "--port", "$ServerPort", "--host", "127.0.0.1") -PassThru -WindowStyle Hidden
  Wait-Http -Uri $baseUrl -TimeoutMs 15000 | Out-Null

  $profile = Join-Path $repoRoot ("artifacts\chrome-profile-v1.8-" + [Guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $profile -Force | Out-Null
  $chromeProcess = Start-Process -FilePath (Find-BrowserPath $ChromePath) -ArgumentList @(
    "--remote-debugging-port=$DebugPort",
    "--remote-allow-origins=*",
    "--user-data-dir=$profile",
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    $baseUrl
  ) -PassThru

  $targets = Wait-Http -Uri $debugUrl -TimeoutMs 20000
  $target = $targets | Where-Object { $_.type -eq "page" } | Select-Object -First 1
  if (-not $target) { throw "No Chrome page target found." }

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
        if ($result.Count -gt 0) { [void]$builder.Append([Text.Encoding]::UTF8.GetString($buffer, 0, $result.Count)) }
      } while (-not $result.EndOfMessage)
      $message = $builder.ToString() | ConvertFrom-Json
      if ($message.id -eq $ExpectedId) {
        if ($message.error) { throw ($message.error | ConvertTo-Json -Depth 20) }
        return $message.result
      }
      if ($message.method -eq "Runtime.consoleAPICalled" -and ($message.params.type -eq "error" -or $message.params.type -eq "assert")) { $script:events += $message }
      if ($message.method -eq "Runtime.exceptionThrown") { $script:events += $message }
    }
  }

  function Invoke-Cdp {
    param([string]$Method, [hashtable]$Params = @{})
    return Receive-Cdp -ExpectedId (Send-Cdp -Method $Method -Params $Params)
  }

  function Eval-Page {
    param([string]$Expression)
    $result = Invoke-Cdp -Method "Runtime.evaluate" -Params @{ expression = $Expression; awaitPromise = $true; returnByValue = $true }
    if ($result.exceptionDetails) { throw ($result.exceptionDetails | ConvertTo-Json -Depth 20) }
    return $result.result.value
  }

  function Wait-For {
    param([string]$Expression, [int]$TimeoutMs = 12000)
    $start = Get-Date
    while (((Get-Date) - $start).TotalMilliseconds -lt $TimeoutMs) {
      try { if (Eval-Page $Expression) { return } } catch {}
      Start-Sleep -Milliseconds 120
    }
    throw "Timed out waiting for $Expression"
  }

  Invoke-Cdp -Method "Runtime.enable" | Out-Null
  Invoke-Cdp -Method "Log.enable" | Out-Null
  Invoke-Cdp -Method "Page.enable" | Out-Null
  Invoke-Cdp -Method "Page.navigate" -Params @{ url = $baseUrl } | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#new-session-button")'
  Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#new-session-button")'

  $areaExists = Eval-Page '!!document.querySelector("#new-session-button") && !!document.querySelector("#session-timeline-list") && !!document.querySelector("#session-stats-panel")'
  if (-not $areaExists) { throw "Session timeline area not found." }
  Eval-Page 'document.querySelector("#ui-mode-expert").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "expert"'

  Eval-Page @'
(() => {
  const tiles = [0,1,2,9,10,11,18,19,20,3,4,13,14,27];
  for (const id of tiles) {
    document.querySelector(`[data-tile-id="${id}"]`).click();
  }
  document.querySelector("#calculate-button").click();
  return true;
})()
'@ | Out-Null
  Wait-For 'document.querySelector("#hand-count").textContent.trim() === "14" && !!document.querySelector("#candidate-body tr")'
  Eval-Page 'document.querySelector("#session-title").value = "v1.8 browser session"; document.querySelector("#new-session-button").click();' | Out-Null
  Wait-For 'document.querySelector("#session-timeline-list").textContent.includes("初始") || document.querySelector("#session-timeline-list").textContent.includes("#0")'

  Eval-Page 'document.querySelector("#session-tile-select").value = "1m"; document.querySelector("#record-self-discard-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("[data-open-session-step]").length >= 2 && document.querySelector("#hand-count").textContent.trim() === "13"'
  Eval-Page 'document.querySelector("#session-actor-select").value = "left"; document.querySelector("#session-tile-select").value = "2m"; document.querySelector("#record-opponent-discard-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("[data-open-session-step]").length >= 3'
  Eval-Page 'document.querySelector("#record-analysis-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("[data-open-session-step]").length >= 4'
  $timelineHas3 = Eval-Page 'document.querySelectorAll("[data-open-session-step]").length >= 4'

  Eval-Page 'document.querySelector("#undo-session-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("[data-open-session-step]").length === 3'
  Eval-Page 'document.querySelector("#redo-session-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("[data-open-session-step]").length >= 4'
  $undoRedo = Eval-Page 'document.querySelectorAll("[data-open-session-step]").length >= 4'

  Eval-Page 'document.querySelector("[data-open-session-step=\"1\"]").click();' | Out-Null
  Wait-For 'document.querySelector("#hand-count").textContent.trim() === "13"'
  $replayStep = Eval-Page 'document.querySelector("#hand-count").textContent.trim() === "13"'

  Eval-Page 'document.querySelector("[data-review-session-step=\"0\"]").click();' | Out-Null
  Wait-For 'document.querySelector("#review-list").textContent.includes("v1.8 browser session")'
  $reviewCreated = Eval-Page 'document.querySelector("#review-list").textContent.includes("v1.8 browser session")'
  Eval-Page 'document.querySelector("[data-training-session-step=\"0\"]").click();' | Out-Null
  Wait-For 'document.querySelector("#training-list").textContent.length > 20'
  $trainingCreated = Eval-Page 'document.querySelector("#training-list").textContent.length > 20'

  $statsVisible = Eval-Page 'document.querySelectorAll("#session-stats-panel .stat-grid span").length >= 5 && document.querySelector("#session-stats-panel").textContent.length > 20'
  Eval-Page 'document.querySelector("#export-session-button").click();' | Out-Null
  Wait-For 'document.querySelector("#session-json-text").value.includes("\"sessions\"")'
  $jsonSafe = Eval-Page '!document.querySelector("#session-json-text").value.includes("base64") && !document.querySelector("#session-json-text").value.includes("blob:")'
  Eval-Page 'document.querySelector("#import-session-button").click();' | Out-Null
  Start-Sleep -Milliseconds 500
  $importOk = Eval-Page 'document.querySelector("#session-status").textContent.length > 0'
  Eval-Page 'document.querySelector("#session-json-text").value = "{bad json"; document.querySelector("#import-session-button").click();' | Out-Null
  Start-Sleep -Milliseconds 500
  $badImportSafe = Eval-Page 'document.querySelector("#session-status").textContent.length > 0'

  Eval-Page 'document.querySelector("#ui-mode-beginner").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "beginner"'
  $beginnerAccessible = Eval-Page '!!document.querySelector("[data-product-section=\"sessionReplay\"]")'
  Eval-Page 'document.querySelector("#ui-mode-expert").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "expert"'

  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'
  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{ width = 390; height = 844; deviceScaleFactor = 1; mobile = $false } | Out-Null
  Start-Sleep -Milliseconds 500
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'
  $mobileOverflowDetails = Eval-Page '`vw=${window.innerWidth}, media=${matchMedia("(max-width: 900px)").matches}, columns=${getComputedStyle(document.querySelector(".layout")).gridTemplateColumns}; ` + Array.from(document.querySelectorAll("body *")).filter((el) => el.scrollWidth > el.clientWidth + 1).slice(0, 30).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${el.className} ${el.scrollWidth}/${el.clientWidth}`).join(" | ")'
  Invoke-Cdp -Method "Emulation.clearDeviceMetricsOverride" | Out-Null

  $screenshot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshotPath = Join-Path $repoRoot "artifacts\tingjing-v1.8-session-replay.png"
  [IO.File]::WriteAllBytes($screenshotPath, [Convert]::FromBase64String($screenshot.data))

  $checks = [ordered]@{
    sessionAreaExists = $areaExists
    timelineHas3Events = $timelineHas3
    undoRedo = $undoRedo
    replayStep = $replayStep
    reviewCreated = $reviewCreated
    trainingCreated = $trainingCreated
    statsVisible = $statsVisible
    jsonSafe = $jsonSafe
    importOk = $importOk
    badImportSafe = $badImportSafe
    beginnerAccessible = $beginnerAccessible
    desktopNoOverflow = $desktopNoOverflow
    mobileNoOverflow = $mobileNoOverflow
    mobileOverflowDetails = $mobileOverflowDetails
    consoleErrorCount = $script:events.Count
    screenshot = $screenshotPath
  }
  $checks.GetEnumerator() | ForEach-Object { Write-Host ("{0}: {1}" -f $_.Key, $_.Value) }
  foreach ($entry in $checks.GetEnumerator()) {
    if ($entry.Key -eq "screenshot") { continue }
    if ($entry.Key -eq "mobileOverflowDetails") { continue }
    if ($entry.Key -eq "consoleErrorCount") {
      if ([int]$entry.Value -ne 0) { throw "Console error count is $($entry.Value)" }
    } elseif (-not $entry.Value) {
      throw "Browser validation failed: $($entry.Key)"
    }
  }
}
finally {
  Cleanup
}
