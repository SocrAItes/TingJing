param(
  [int]$ServerPort = 4180,
  [int]$DebugPort = 9238,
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

  $profile = Join-Path $repoRoot ("artifacts\chrome-profile-v2.0-" + [Guid]::NewGuid().ToString("N"))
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
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#local-data-summary")'
  Eval-Page 'localStorage.clear(); window.confirm = () => true; location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#local-data-summary")'
  Eval-Page 'window.confirm = () => true; document.querySelector("#ui-mode-expert").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "expert"'

  $manifestLink = Eval-Page 'document.querySelector("link[rel=\"manifest\"]")?.getAttribute("href") === "manifest.webmanifest"'
  $dataCenterArea = Eval-Page '!!document.querySelector("[data-product-section=\"pwaDataCenter\"]") && !!document.querySelector("#export-all-data-button")'
  $onlineStatus = Eval-Page 'document.querySelector("#pwa-online-status").textContent.trim().length > 0'
  $swReadyState = Eval-Page @'
new Promise((resolve) => {
  if (!("serviceWorker" in navigator)) {
    resolve(document.querySelector("#pwa-sw-status").textContent.trim().length > 0 ? "unsupported-with-message" : "unsupported-no-message");
    return;
  }
  let done = false;
  const finish = (value) => {
    if (done) return;
    done = true;
    resolve(value);
  };
  navigator.serviceWorker.ready.then(() => finish("ready")).catch((error) => finish(`error:${error.message}`));
  setTimeout(() => finish(document.querySelector("#pwa-sw-status").textContent.trim() || "timeout"), 8000);
})
'@

  $versionBadge = Eval-Page '!!document.querySelector("#app-version-badge") && document.querySelector("#app-version-badge").textContent.includes("2.0")'
  $privacyNotice = Eval-Page '!!document.querySelector("#privacy-notice") && document.querySelector("#privacy-notice").textContent.length > 20'
  $titleVersion = Eval-Page 'document.title.includes("v2.0")'
  $h1Version = Eval-Page 'document.querySelector("h1").textContent.includes("v2.0")'

  Eval-Page @'
(() => {
  const now = new Date().toISOString();
  localStorage.setItem("tingjing.reviews.v1", JSON.stringify([{ id: "review-browser-v20", schemaVersion: 1, createdAt: now, title: "v2.0 review", state: {}, analysis: {} }]));
  localStorage.setItem("tingjing.training.v1", JSON.stringify([{ id: "training-browser-v20", schemaVersion: 1, createdAt: now, prompt: "v2.0 training", state: {}, answer: { bestDiscard: "1m", acceptedDiscards: ["1m"], mode: "balanced", explanation: "test" } }]));
  localStorage.setItem("tingjing.sessions.v1", JSON.stringify([{ id: "session-browser-v20", schemaVersion: 1, createdAt: now, updatedAt: now, title: "v2.0 session", initialState: { concealedHand: [], selfMelds: [], tableState: {}, rulePackId: "hong-kong-guangdong-no-flower-beta", ruleConfig: {} }, events: [], undoneEvents: [], summary: { eventCount: 0, decisionCount: 0, lastEventAt: "" } }]));
  localStorage.setItem("tingjing.visionTemplates.v1", JSON.stringify([{ id: "tpl-browser-v20", schemaVersion: 1, createdAt: now, tile: "1m", label: "1m", source: "browser-validation", imageProfile: { width: 16, height: 24, colorMode: "grayscale", normalization: "centered-mean" }, fingerprint: Array.from({ length: 384 }, () => 0.25), sampleCount: 1, note: "" }]));
  location.reload();
  return true;
})()
'@ | Out-Null
  Wait-For 'document.readyState === "complete" && document.querySelectorAll("#local-data-summary strong").length >= 6'
  Eval-Page 'window.confirm = () => true; document.querySelector("#ui-mode-expert").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "expert"'
  $summaryUpdated = Eval-Page 'Array.from(document.querySelectorAll("#local-data-summary strong")).filter((el) => Number(el.textContent) >= 1).length >= 4'

  Eval-Page 'document.querySelector("#export-all-data-button").click();' | Out-Null
  Wait-For 'document.querySelector("#data-center-json-text").value.includes("\"app\": \"TingJing\"")'
  $exportSafe = Eval-Page '(() => { const value = document.querySelector("#data-center-json-text").value; return value.includes("\"reviews\"") && value.includes("\"sessions\"") && !value.includes("base64") && !value.includes("blob:"); })()'
  $backupJson = Eval-Page 'document.querySelector("#data-center-json-text").value'

  Eval-Page 'document.querySelector("#data-center-json-text").value = `{bad json`; document.querySelector("#import-all-data-button").click();' | Out-Null
  Start-Sleep -Milliseconds 500
  $badImportSafe = Eval-Page 'document.querySelector("#data-center-status").textContent.length > 0'
  $escapedBackup = ($backupJson | ConvertTo-Json -Compress)
  Eval-Page "document.querySelector('#data-center-json-text').value = $escapedBackup; document.querySelector('#import-all-data-button').click();" | Out-Null
  Start-Sleep -Milliseconds 500
  $importOk = Eval-Page 'document.querySelector("#data-center-status").textContent.trim().length > 0'

  Eval-Page 'document.querySelector("#clear-data-domain-select").value = "reviews"; document.querySelector("#clear-data-domain-button").click();' | Out-Null
  Start-Sleep -Milliseconds 500
  $clearDomainOk = Eval-Page 'document.querySelector("#data-center-status").textContent.trim().length > 0 && document.querySelectorAll("#local-data-summary strong").length >= 6'
  Eval-Page 'document.querySelector("#pwa-clear-cache-button").click();' | Out-Null
  Start-Sleep -Milliseconds 800
  $clearCacheOk = Eval-Page 'document.querySelector("#data-center-status").textContent.length > 0 || document.querySelector("#pwa-cache-status").textContent.length > 0'

  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'
  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{ width = 390; height = 844; deviceScaleFactor = 1; mobile = $false } | Out-Null
  Start-Sleep -Milliseconds 500
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'
  $mobileOverflowDetails = Eval-Page '`vw=${window.innerWidth}, columns=${getComputedStyle(document.querySelector(".layout")).gridTemplateColumns}; ` + Array.from(document.querySelectorAll("body *")).filter((el) => el.scrollWidth > el.clientWidth + 1).slice(0, 30).map((el) => `${el.tagName.toLowerCase()}#${el.id}.${el.className} ${el.scrollWidth}/${el.clientWidth}`).join(" | ")'
  Invoke-Cdp -Method "Emulation.clearDeviceMetricsOverride" | Out-Null

  $screenshot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshotPath = Join-Path $repoRoot "artifacts\tingjing-v2.0-release.png"
  [IO.File]::WriteAllBytes($screenshotPath, [Convert]::FromBase64String($screenshot.data))

  $checks = [ordered]@{
    manifestLink = $manifestLink
    serviceWorkerState = $swReadyState
    dataCenterArea = $dataCenterArea
    onlineStatus = $onlineStatus
    versionBadge = $versionBadge
    privacyNotice = $privacyNotice
    titleVersion = $titleVersion
    h1Version = $h1Version
    summaryUpdated = $summaryUpdated
    exportSafe = $exportSafe
    badImportSafe = $badImportSafe
    importOk = $importOk
    clearDomainOk = $clearDomainOk
    clearCacheOk = $clearCacheOk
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
    if ($entry.Key -eq "serviceWorkerState") {
      if ([string]::IsNullOrWhiteSpace([string]$entry.Value) -or [string]$entry.Value -eq "unsupported-no-message") { throw "Service Worker state is not visible." }
    } elseif ($entry.Key -eq "consoleErrorCount") {
      if ([int]$entry.Value -ne 0) { throw "Console error count is $($entry.Value)" }
    } elseif (-not $entry.Value) {
      throw "Browser validation failed: $($entry.Key)"
    }
  }
}
finally {
  Cleanup
}
