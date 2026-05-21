param(
  [int]$ServerPort = 4174,
  [int]$DebugPort = 9232,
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

  $profile = Join-Path $repoRoot ("artifacts\chrome-profile-v1.3-" + [Guid]::NewGuid().ToString("N"))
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

  function Click-Tiles {
    param([int[]]$Tiles)
    $json = "[" + ($Tiles -join ",") + "]"
    Eval-Page "document.querySelector('#clear-button').click(); $json.forEach(id => document.querySelector('[data-tile-id=`"' + id + '`"]').click()); document.querySelector('#calculate-button').click();" | Out-Null
  }

  Invoke-Cdp -Method "Runtime.enable" | Out-Null
  Invoke-Cdp -Method "Log.enable" | Out-Null
  Invoke-Cdp -Method "Page.enable" | Out-Null
  Invoke-Cdp -Method "Page.navigate" -Params @{ url = $baseUrl } | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#rule-pack-select")'
  Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#rule-pack-select")'

  $optionCount = Eval-Page 'document.querySelector("#rule-pack-select").options.length'
  if ($optionCount -lt 5) { throw "Expected at least 4 built-in rule packs plus manual option." }

  Click-Tiles @(0,0,0,9,10,11,18,19,20,21,22,23,7,7)
  Wait-For 'document.querySelector("#win-status-pill").className.includes("good")'
  $defaultLegal = Eval-Page 'document.querySelector("#win-status-pill").className.includes("good")'

  Eval-Page 'document.querySelector("#rule-pack-select").value = "guangdong-chicken-pinghu-one-fan-beta"; document.querySelector("#rule-pack-select").dispatchEvent(new Event("change"));' | Out-Null
  Wait-For 'document.querySelector("#min-fan").value === "1"'
  Wait-For 'document.querySelector("#win-status-pill").className.includes("bad")'
  $oneFanRejectsChicken = Eval-Page 'document.querySelector("#win-status-pill").className.includes("bad")'

  Eval-Page 'document.querySelector("#rule-pack-select").value = "push-down-hu-training-beta"; document.querySelector("#rule-pack-select").dispatchEvent(new Event("change"));' | Out-Null
  Wait-For 'document.querySelector("#allow-thirteen").checked === false'
  $thirteenDisabled = Eval-Page 'document.querySelector("#allow-thirteen").checked === false'

  Eval-Page 'document.querySelector("#min-fan").value = "3"; document.querySelector("#min-fan").dispatchEvent(new Event("change")); document.querySelector("#custom-rule-label").value = "browser custom rule"; document.querySelector("#custom-rule-description").value = "v1.3 validation"; document.querySelector("#save-rule-pack-button").click();' | Out-Null
  Wait-For 'Array.from(document.querySelector("#rule-pack-select").options).some(option => option.textContent.includes("browser custom rule"))'
  $customSaved = Eval-Page 'Array.from(document.querySelector("#rule-pack-select").options).some(option => option.textContent.includes("browser custom rule"))'
  Eval-Page 'document.querySelector("#delete-rule-pack-button").click();' | Out-Null
  Wait-For '!Array.from(document.querySelector("#rule-pack-select").options).some(option => option.textContent.includes("browser custom rule"))'
  $customDeleted = Eval-Page '!Array.from(document.querySelector("#rule-pack-select").options).some(option => option.textContent.includes("browser custom rule"))'

  Click-Tiles @(0,1,2,9,10,11,18,19,20,27,27,31,31,13)
  Eval-Page 'window.__TINGJING_FORCE_SIMULATION_MODE = "fallback"; window.__TINGJING_SIMULATION_CACHE_MODE = "bypass"; document.querySelector("#simulation-trials").value = "200"; document.querySelector("#run-simulation-button").click();' | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "completed"' 90000
  Eval-Page 'document.querySelector("#rule-pack-select").value = "guangdong-chicken-pinghu-one-fan-beta"; document.querySelector("#rule-pack-select").dispatchEvent(new Event("change"));' | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "idle"'
  $simulationInvalidated = Eval-Page 'document.querySelector("#simulation-diagnostics").dataset.status === "idle"'

  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'
  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{ width = 390; height = 1200; deviceScaleFactor = 1; mobile = $true } | Out-Null
  Start-Sleep -Milliseconds 300
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

  if ($script:events.Count -ne 0) { throw "$($script:events.Count) console errors" }
  if (-not $desktopNoOverflow) { throw "Desktop body has horizontal overflow" }
  if (-not $mobileNoOverflow) { throw "390px body has horizontal overflow" }

  $shot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshot = Join-Path $repoRoot "artifacts\tingjing-v1.3-rule-packs.png"
  [IO.Directory]::CreateDirectory((Split-Path $screenshot)) | Out-Null
  [IO.File]::WriteAllBytes($screenshot, [Convert]::FromBase64String($shot.data))

  [ordered]@{
    optionCount = $optionCount
    defaultLegal = $defaultLegal
    oneFanRejectsChicken = $oneFanRejectsChicken
    thirteenDisabled = $thirteenDisabled
    customSaved = $customSaved
    customDeleted = $customDeleted
    simulationInvalidated = $simulationInvalidated
    desktopNoOverflow = $desktopNoOverflow
    mobileNoOverflow = $mobileNoOverflow
    consoleErrorCount = $script:events.Count
    screenshot = $screenshot
  } | ConvertTo-Json -Depth 10
} finally {
  Cleanup
}
