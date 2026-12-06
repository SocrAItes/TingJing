param(
  [int]$ServerPort = 4175,
  [int]$DebugPort = 9233,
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
  $serverProcess = Start-Process -FilePath "node" -ArgumentList @("scripts\serve-static.mjs", "--port", "$ServerPort", "--host", "127.0.0.1") -PassThru -WindowStyle Hidden
  Wait-Http -Uri $baseUrl -TimeoutMs 15000 | Out-Null

  $profile = Join-Path $repoRoot ("artifacts\chrome-profile-v1.4-" + [Guid]::NewGuid().ToString("N"))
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

  function Load-Example {
    param([string]$Id)
    Eval-Page "document.querySelector('#example-scenario-select').value = '$Id'; document.querySelector('#example-scenario-select').dispatchEvent(new Event('change')); document.querySelector('#load-example-button').click();" | Out-Null
    Wait-For "document.querySelector('#recommend-title').textContent.trim().length > 0 && !document.querySelector('#recommend-title').textContent.includes('录入')" 15000
  }

  Invoke-Cdp -Method "Runtime.enable" | Out-Null
  Invoke-Cdp -Method "Log.enable" | Out-Null
  Invoke-Cdp -Method "Page.enable" | Out-Null
  Invoke-Cdp -Method "Page.navigate" -Params @{ url = $baseUrl } | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#ui-mode-beginner")'
  Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#ui-mode-beginner")'

  $defaultBeginner = Eval-Page 'document.body.dataset.uiMode === "beginner" && document.querySelector("#ui-mode-beginner").classList.contains("active")'
  if (-not $defaultBeginner) { throw "Expected beginner mode by default." }

  $beginnerCollapsed = Eval-Page 'document.querySelector("[data-product-section=\"candidates\"]").classList.contains("is-collapsed") && document.querySelector("[data-product-section=\"simulation\"]").classList.contains("is-collapsed")'
  if (-not $beginnerCollapsed) { throw "Expected advanced sections collapsed in beginner mode." }

  Load-Example "quick-win-basic"
  $quickRecommendation = Eval-Page 'document.querySelector("#recommend-title").textContent.trim().length > 0 && Number(document.querySelector("#candidate-total").textContent.replace(/\D/g, "")) > 0'
  $handBeforeModeSwitch = Eval-Page 'document.querySelector("#hand-count").textContent'

  Eval-Page 'document.querySelector("#ui-mode-expert").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "expert"'
  $expertMode = Eval-Page 'document.body.dataset.uiMode === "expert" && document.querySelector("#ui-mode-expert").classList.contains("active")'
  $handAfterModeSwitch = Eval-Page 'document.querySelector("#hand-count").textContent'
  $handPreserved = $handBeforeModeSwitch -eq $handAfterModeSwitch
  $expertExpanded = Eval-Page '!document.querySelector("[data-product-section=\"candidates\"]").classList.contains("is-collapsed") && !document.querySelector("[data-product-section=\"simulation\"]").classList.contains("is-collapsed")'

  Eval-Page 'document.querySelector("#rule-pack-select").value = "guangdong-chicken-pinghu-one-fan-beta"; document.querySelector("#rule-pack-select").dispatchEvent(new Event("change"));' | Out-Null
  Wait-For 'document.querySelector("#min-fan").value === "1"'
  $rulePackSwitch = Eval-Page 'document.querySelector("#min-fan").value === "1"'

  Load-Example "one-fan-chicken-illegal"
  Wait-For 'document.querySelector("#win-status-pill").className.includes("bad")'
  $oneFanIllegal = Eval-Page 'document.querySelector("#win-status-pill").className.includes("bad")'

  Load-Example "defense-danger-tong"
  $defenseRisk = Eval-Page 'document.querySelector("#intent-total").textContent.replace(/\D/g, "") !== "0" || document.querySelector("#candidate-body").textContent.includes("风险")'

  Load-Example "melded-single-wait"
  $meldedState = Eval-Page 'document.querySelector("#self-meld-rack").querySelectorAll(".meld-card").length >= 4 && document.querySelector("#wait-status-pill").textContent.trim().length > 0'

  Load-Example "quick-win-basic"
  Eval-Page 'document.querySelector("#ui-mode-expert").click(); window.__TINGJING_FORCE_SIMULATION_MODE = "fallback"; window.__TINGJING_SIMULATION_CACHE_MODE = "bypass"; document.querySelector("#simulation-trials").value = "200"; document.querySelector("#run-simulation-button").click();' | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "completed"' 90000
  $simulationCompleted = Eval-Page 'document.querySelector("#simulation-diagnostics").dataset.status === "completed" && document.querySelector("#simulation-summary").textContent.length > 0'

  Eval-Page 'document.querySelector("#review-title").value = "v1.4 browser review"; document.querySelector("#save-review-button").click();' | Out-Null
  Wait-For 'document.querySelector("#review-list").querySelector("[data-create-training]")'
  $reviewSaved = Eval-Page 'document.querySelector("#review-list").textContent.includes("v1.4 browser review")'
  Eval-Page 'document.querySelector("#review-list").querySelector("[data-create-training]").click();' | Out-Null
  Wait-For 'document.querySelector("#training-list").querySelector("[data-open-training]")'
  $trainingCreated = Eval-Page 'document.querySelector("#training-list").querySelector("[data-open-training]") !== null'

  Eval-Page 'document.querySelector("#export-data-button").click();' | Out-Null
  Wait-For 'document.querySelector("#review-json-text").value.includes("TingJing")'
  $dataIoAccessible = Eval-Page 'document.querySelector("#review-json-text").value.includes("TingJing")'

  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'
  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{ width = 390; height = 1200; deviceScaleFactor = 1; mobile = $true } | Out-Null
  Start-Sleep -Milliseconds 300
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

  if ($script:events.Count -ne 0) { throw "$($script:events.Count) console errors" }
  if (-not $desktopNoOverflow) { throw "Desktop body has horizontal overflow" }
  if (-not $mobileNoOverflow) { throw "390px body has horizontal overflow" }

  $shot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshot = Join-Path $repoRoot "artifacts\tingjing-v1.4-product-ui.png"
  [IO.Directory]::CreateDirectory((Split-Path $screenshot)) | Out-Null
  [IO.File]::WriteAllBytes($screenshot, [Convert]::FromBase64String($shot.data))

  [ordered]@{
    defaultBeginner = $defaultBeginner
    beginnerCollapsed = $beginnerCollapsed
    expertMode = $expertMode
    handPreserved = $handPreserved
    expertExpanded = $expertExpanded
    rulePackSwitch = $rulePackSwitch
    quickRecommendation = $quickRecommendation
    oneFanIllegal = $oneFanIllegal
    defenseRisk = $defenseRisk
    meldedState = $meldedState
    simulationCompleted = $simulationCompleted
    reviewSaved = $reviewSaved
    trainingCreated = $trainingCreated
    dataIoAccessible = $dataIoAccessible
    desktopNoOverflow = $desktopNoOverflow
    mobileNoOverflow = $mobileNoOverflow
    consoleErrorCount = $script:events.Count
    screenshot = $screenshot
  } | ConvertTo-Json -Depth 10
} finally {
  Cleanup
}
