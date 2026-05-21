param(
  [int]$ServerPort = 4176,
  [int]$DebugPort = 9234,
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

  $profile = Join-Path $repoRoot ("artifacts\chrome-profile-v1.5-" + [Guid]::NewGuid().ToString("N"))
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
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#image-file-input")'
  Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#image-file-input")'

  $imageAreaExists = Eval-Page '!!document.querySelector("[data-product-section=\"imageInput\"]") && !!document.querySelector("#image-generate-slots-button")'
  if (-not $imageAreaExists) { throw "Image input area not found." }

  $defaultBeginner = Eval-Page 'document.body.dataset.uiMode === "beginner"'
  Eval-Page 'document.querySelector("#ui-mode-expert").click();' | Out-Null
  Wait-For 'document.body.dataset.uiMode === "expert"'
  $expertMode = Eval-Page 'document.body.dataset.uiMode === "expert"'

  Eval-Page @'
new Promise((resolve, reject) => {
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 260;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f7f1df";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#1f3d36";
  ctx.font = "28px sans-serif";
  ctx.fillText("TingJing v1.5 test hand", 40, 70);
  canvas.toBlob((blob) => {
    if (!blob) { reject(new Error("canvas toBlob failed")); return; }
    const file = new File([blob], "browser-hand.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector("#image-file-input");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    resolve(true);
  }, "image/png");
})
'@ | Out-Null

  Wait-For 'document.querySelector("#image-preview:not([hidden])") && document.querySelector("#image-meta").textContent.includes("browser-hand.png")' 15000
  $imagePreview = Eval-Page '!document.querySelector("#image-preview").hidden && document.querySelector("#image-preview").src.startsWith("blob:") && document.querySelector("#image-meta").textContent.includes("browser-hand.png")'
  if (-not $imagePreview) { throw "Image preview did not render with local blob URL." }

  Eval-Page 'document.querySelector("#image-slot-count").value = "14"; document.querySelector("#image-generate-slots-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("[data-image-slot-tile]").length === 14'
  $slotCount = Eval-Page 'document.querySelectorAll("[data-image-slot-tile]").length'
  if ($slotCount -ne 14) { throw "Expected 14 generated image slots." }

  Eval-Page @'
(() => {
  const tiles = ["1m","2m","3m","1p","2p","3p","1s","2s","3s","4m","5m","5p","6p","E"];
  for (let index = 0; index < tiles.length; index += 1) {
    const select = document.querySelectorAll("[data-image-slot-tile]")[index];
    select.value = tiles[index];
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  document.querySelector("#image-apply-button").click();
  return true;
})()
'@ | Out-Null
  Wait-For 'document.querySelector("#hand-count").textContent.trim() === "14" && !document.querySelector("#recommend-title").textContent.includes("录入")' 15000
  $appliedHand = Eval-Page 'document.querySelector("#hand-count").textContent.trim() === "14" && document.querySelector("#hand-rack").querySelectorAll(".hand-tile").length === 14'
  $autoCalculated = Eval-Page 'Number(document.querySelector("#candidate-total").textContent.replace(/\D/g, "")) > 0 || document.querySelector("#win-status-pill").textContent.trim().length > 0'
  $simulationCleared = Eval-Page 'document.querySelector("#simulation-diagnostics").dataset.status === "idle"'
  if (-not $appliedHand) { throw "Image slots were not applied to a 14-tile hand." }
  if (-not $autoCalculated) { throw "Image apply did not trigger analysis." }
  if (-not $simulationCleared) { throw "Image apply did not clear stale simulation diagnostics." }

  Eval-Page @'
(() => {
  for (let index = 0; index < 14; index += 1) {
    const select = document.querySelectorAll("[data-image-slot-tile]")[index];
    select.value = index < 5 ? "1m" : "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  document.querySelector("#image-apply-button").click();
  return true;
})()
'@ | Out-Null
  Wait-For 'document.querySelector("#image-input-status").className.includes("bad") && document.querySelector("#image-input-errors").textContent.trim().length > 0' 15000
  $duplicateError = Eval-Page 'document.querySelector("#image-input-status").className.includes("bad") && document.querySelector("#image-input-errors").textContent.trim().length > 0'
  if (-not $duplicateError) { throw "Duplicate tile error was not shown." }

  Eval-Page @'
(() => {
  const tiles = ["1m","2m","3m","1p","2p","3p","1s","2s","3s","4m","5m","5p","6p","E"];
  for (let index = 0; index < tiles.length; index += 1) {
    const select = document.querySelectorAll("[data-image-slot-tile]")[index];
    select.value = tiles[index];
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  document.querySelector("#image-apply-button").click();
  return true;
})()
'@ | Out-Null
  Wait-For 'document.querySelector("#hand-count").textContent.trim() === "14"'

  Eval-Page 'window.__TINGJING_FORCE_SIMULATION_MODE = "fallback"; window.__TINGJING_SIMULATION_CACHE_MODE = "bypass"; document.querySelector("#simulation-trials").value = "200"; document.querySelector("#run-simulation-button").click();' | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "completed"' 90000
  $simulationCompleted = Eval-Page 'document.querySelector("#simulation-diagnostics").dataset.status === "completed"'
  if (-not $simulationCompleted) { throw "200 trial simulation did not complete." }

  Eval-Page 'document.querySelector("#review-title").value = "v1.5 image review"; document.querySelector("#save-review-button").click();' | Out-Null
  Wait-For 'document.querySelector("#review-list").textContent.includes("v1.5 image review")'
  $reviewSaved = Eval-Page 'document.querySelector("#review-list").textContent.includes("v1.5 image review")'
  if (-not $reviewSaved) { throw "Review was not saved from image-applied state." }
  Eval-Page 'document.querySelector("#review-list").querySelector("[data-create-training]").click();' | Out-Null
  Wait-For 'document.querySelector("#training-list").querySelector("[data-open-training]")'
  $trainingCreated = Eval-Page 'document.querySelector("#training-list").querySelector("[data-open-training]") !== null'
  if (-not $trainingCreated) { throw "Training question was not created from image-applied review." }

  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'
  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{ width = 390; height = 1200; deviceScaleFactor = 1; mobile = $true } | Out-Null
  Start-Sleep -Milliseconds 300
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

  if ($script:events.Count -ne 0) { throw "$($script:events.Count) console errors" }
  if (-not $desktopNoOverflow) { throw "Desktop body has horizontal overflow" }
  if (-not $mobileNoOverflow) { throw "390px body has horizontal overflow" }

  $shot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshot = Join-Path $repoRoot "artifacts\tingjing-v1.5-image-input.png"
  [IO.Directory]::CreateDirectory((Split-Path $screenshot)) | Out-Null
  [IO.File]::WriteAllBytes($screenshot, [Convert]::FromBase64String($shot.data))

  [ordered]@{
    defaultBeginner = $defaultBeginner
    expertMode = $expertMode
    imageAreaExists = $imageAreaExists
    imagePreview = $imagePreview
    slotCount = $slotCount
    appliedHand = $appliedHand
    autoCalculated = $autoCalculated
    simulationCleared = $simulationCleared
    duplicateError = $duplicateError
    simulationCompleted = $simulationCompleted
    reviewSaved = $reviewSaved
    trainingCreated = $trainingCreated
    desktopNoOverflow = $desktopNoOverflow
    mobileNoOverflow = $mobileNoOverflow
    consoleErrorCount = $script:events.Count
    screenshot = $screenshot
  } | ConvertTo-Json -Depth 10
} finally {
  Cleanup
}
