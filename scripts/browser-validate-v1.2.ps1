$ErrorActionPreference = "Stop"

$baseUrl = "http://127.0.0.1:4183/"
$debugUrl = "http://127.0.0.1:9231/json"

$serverJob = $null
$socket = $null

function Cleanup {
  if ($socket) {
    try { Invoke-Cdp -Method "Browser.close" | Out-Null } catch {}
    try { $socket.Dispose() } catch {}
  }
  if ($serverJob) {
    try { Stop-Job $serverJob -ErrorAction SilentlyContinue } catch {}
    try { Remove-Job $serverJob -ErrorAction SilentlyContinue } catch {}
  }
}

try {
  # Start HTTP server
  $serverJob = Start-Job -ScriptBlock {
    Set-Location "D:\Code\Projects\TingJing"
    python -m http.server 4183 --bind 127.0.0.1
  }
  Start-Sleep -Seconds 1

  # Verify server is up
  try {
    Invoke-WebRequest -Uri $baseUrl -UseBasicParsing | Out-Null
  } catch {
    throw "HTTP server failed to start on $baseUrl : $_"
  }

  # Connect to Chrome remote debugging
  try {
    $targets = Invoke-RestMethod -Uri $debugUrl
  } catch {
    throw "Cannot connect to Chrome remote debugging at $debugUrl. Start Chrome with: chrome.exe --remote-debugging-port=9231"
  }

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
    param([string]$Field)
    return Eval-Page "document.querySelector('#simulation-diagnostics').dataset.$Field"
  }

  function Wait-Sim-Done {
    param([int]$TimeoutMs = 120000)
    Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status !== "running"' $TimeoutMs
    Wait-For '!document.querySelector("#run-simulation-button").disabled' 5000
  }

  function Run-Sim-Assert {
    param([int]$Trials, [string]$ExpectedMode, [string]$Label)
    $script:events = @()
    Eval-Page "document.querySelector('#simulation-trials').value = '$Trials'; document.querySelector('#run-simulation-button').click();" | Out-Null
    $simStart = Get-Date
    Wait-Sim-Done 180000
    $simMs = [int]((Get-Date) - $simStart).TotalMilliseconds

    $status = Get-Diagnostics "status"
    $mode = Get-Diagnostics "executionMode"
    $percent = Get-Diagnostics "percent"
    $runDisabled = Eval-Page 'document.querySelector("#run-simulation-button").disabled'
    $errCount = $script:events.Count

    if ($status -ne "completed") { throw "$Label : expected status=completed, got $status" }
    if ($mode -ne $ExpectedMode) { throw "$Label : expected executionMode=$ExpectedMode, got $mode" }
    if ($percent -ne "100") { throw "$Label : expected percent=100, got $percent" }
    if ($runDisabled -ne $false) { throw "$Label : run button still disabled after completion" }
    if ($errCount -ne 0) { throw "$Label : $errCount console errors" }

    return @{ label = $Label; trials = $Trials; mode = $mode; elapsedMs = $simMs; tps = if ($simMs -gt 0) { [math]::Round($Trials * 2 / ($simMs / 1000)) } else { 0 } }
  }

  # Enable runtime/logging
  Invoke-Cdp -Method "Runtime.enable" | Out-Null
  Invoke-Cdp -Method "Log.enable" | Out-Null
  Invoke-Cdp -Method "Page.enable" | Out-Null

  # Navigate and wait for load
  Invoke-Cdp -Method "Page.navigate" -Params @{ url = $baseUrl } | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#calculate-button")'
  Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
  Wait-For 'document.readyState === "complete" && !!document.querySelector("#calculate-button")'

  # Basic hand analysis flow
  Eval-Page '([0,1,2,9,10,11,18,19,20,27,27,31,31,13]).forEach(id => document.querySelector("[data-tile-id=\"" + id + "\"]").click())' | Out-Null
  Eval-Page 'document.querySelector("#calculate-button").click()' | Out-Null
  Wait-For 'document.querySelector("#candidate-body tr") && document.querySelector("#user-discard-select option")'
  $oldFlow = Eval-Page 'document.querySelector("#candidate-body").textContent.length > 20 && document.querySelector("#route-grid").children.length >= 4'

  # ====== Worker path (force worker mode) ======
  Eval-Page 'window.__TINGJING_FORCE_SIMULATION_MODE = "worker";' | Out-Null

  $worker200 = Run-Sim-Assert -Trials 200 -ExpectedMode "worker" -Label "Worker 200"
  $worker1k = Run-Sim-Assert -Trials 1000 -ExpectedMode "worker" -Label "Worker 1000"
  $worker3k = Run-Sim-Assert -Trials 3000 -ExpectedMode "worker" -Label "Worker 3000"

  # Cache hit test (same config, should be instant)
  Eval-Page "document.querySelector('#run-simulation-button').click();" | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "completed"' 5000
  $cacheMode = Get-Diagnostics "executionMode"
  if ($cacheMode -ne "cache") { throw "Cache hit: expected executionMode=cache, got $cacheMode" }
  $cacheDuration = Get-Diagnostics "durationMs"

  # ====== Fallback path (force fallback mode) ======
  Eval-Page 'window.__TINGJING_FORCE_SIMULATION_MODE = "fallback";' | Out-Null

  $fallback200 = Run-Sim-Assert -Trials 200 -ExpectedMode "fallback" -Label "Fallback 200"
  $fallback1k = Run-Sim-Assert -Trials 1000 -ExpectedMode "fallback" -Label "Fallback 1000"

  # ====== Cancel path ======
  Eval-Page 'window.__TINGJING_FORCE_SIMULATION_MODE = "worker";' | Out-Null
  Eval-Page 'document.querySelector("#simulation-trials").value = "3000"; document.querySelector("#run-simulation-button").click();' | Out-Null
  Start-Sleep -Milliseconds 800

  $cancelVisible = Eval-Page 'document.querySelector("#cancel-simulation-button").style.display !== "none"'
  if (-not $cancelVisible) { throw "Cancel button not visible during simulation" }

  Eval-Page 'document.querySelector("#cancel-simulation-button").click();' | Out-Null
  Wait-For 'document.querySelector("#simulation-diagnostics").dataset.status === "cancelled"' 10000

  $cancelStatus = Get-Diagnostics "status"
  $cancelRunDisabled = Eval-Page 'document.querySelector("#run-simulation-button").disabled'
  $cancelErrCount = $script:events.Count

  if ($cancelStatus -ne "cancelled") { throw "Cancel: expected status=cancelled, got $cancelStatus" }
  if ($cancelRunDisabled -ne $false) { throw "Cancel: run button still disabled" }
  if ($cancelErrCount -ne 0) { throw "Cancel: $cancelErrCount console errors" }

  # ====== Review/training flow ======
  Eval-Page 'window.__TINGJING_FORCE_SIMULATION_MODE = "fallback";' | Out-Null
  Eval-Page 'document.querySelector("#simulation-trials").value = "200"; document.querySelector("#run-simulation-button").click();' | Out-Null
  Wait-Sim-Done 60000

  Eval-Page 'document.querySelector("#review-title").value = "browser v1.2.1"; document.querySelector("#review-tags").value = "test"; document.querySelector("#review-note").value = "diag check"; document.querySelector("#save-review-button").click();' | Out-Null
  Wait-For 'document.querySelectorAll("#review-list .history-item").length >= 1'
  $savedReview = Eval-Page 'document.querySelectorAll("#review-list .history-item").length'

  Eval-Page 'document.querySelector("#user-discard-select").selectedIndex = 0; document.querySelector("#user-reason").value = "test"; document.querySelector("#generate-review-button").click();' | Out-Null
  Wait-For '!!document.querySelector("#review-score-pill")'
  $reviewGenerated = Eval-Page 'document.querySelector("#review-score-pill").textContent.length > 0'

  Eval-Page 'document.querySelector("[data-open-review]").click();' | Out-Null
  Wait-For 'document.querySelector("#hand-count").textContent.trim() === "14"'
  Eval-Page 'document.querySelector("[data-create-training]").click();' | Out-Null
  Wait-For 'document.querySelectorAll("#training-list .history-item").length >= 1'
  Eval-Page 'document.querySelector("[data-open-training]").click();' | Out-Null
  Wait-For '!document.querySelector("#submit-training-answer").disabled'
  $bestDiscard = Eval-Page 'JSON.parse(localStorage.getItem("tingjing.training.v1"))[0].answer.bestDiscard'
  Eval-Page "document.querySelector('#training-answer-select').value = '$bestDiscard'; document.querySelector('#submit-training-answer').click();" | Out-Null
  Wait-For 'document.querySelector("#training-result").textContent.includes("100")'
  $correctAnswer = Eval-Page 'document.querySelector("#training-result").textContent.includes("100")'

  # Export/import
  Eval-Page 'document.querySelector("#export-data-button").click();' | Out-Null
  $exportedLength = Eval-Page 'document.querySelector("#review-json-text").value.length'
  Eval-Page 'document.querySelector("#import-data-button").click();' | Out-Null
  Wait-For 'document.querySelector("#data-io-status").textContent.length > 0'
  $importOk = Eval-Page 'document.querySelector("#data-io-status").textContent.length > 0 && !document.querySelector("#data-io-status").className.includes("bad")'

  # Desktop overflow check
  $desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

  # Mobile overflow check
  Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{
    width = 390; height = 1200; deviceScaleFactor = 1; mobile = $true
  } | Out-Null
  Start-Sleep -Milliseconds 300
  $mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

  # Screenshot
  $shot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{ format = "png"; captureBeyondViewport = $true }
  $screenshot = Join-Path (Get-Location) "artifacts\tingjing-v1.2.1-worker-validation.png"
  [IO.Directory]::CreateDirectory((Split-Path $screenshot)) | Out-Null
  [IO.File]::WriteAllBytes($screenshot, [Convert]::FromBase64String($shot.data))

  $summary = [ordered]@{
    oldFlow = $oldFlow
    worker200ms = $worker200.elapsedMs
    worker1000ms = $worker1k.elapsedMs
    worker3000ms = $worker3k.elapsedMs
    fallback200ms = $fallback200.elapsedMs
    fallback1000ms = $fallback1k.elapsedMs
    cacheHit = ($cacheMode -eq "cache")
    cacheDurationMs = $cacheDuration
    cancelStatus = $cancelStatus
    cancelRunDisabled = $cancelRunDisabled
    savedReview = $savedReview
    reviewGenerated = $reviewGenerated
    correctAnswer = $correctAnswer
    exportedLength = $exportedLength
    importOk = $importOk
    desktopNoOverflow = $desktopNoOverflow
    mobileNoOverflow = $mobileNoOverflow
    screenshot = $screenshot
    consoleErrorCount = $script:events.Count
  }
  $summary | ConvertTo-Json -Depth 10

} finally {
  Cleanup
}
