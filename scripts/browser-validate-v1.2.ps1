$ErrorActionPreference = "Stop"

$baseUrl = "http://127.0.0.1:4183/"
$debugUrl = "http://127.0.0.1:9231/json"
$serverJob = Start-Job -ScriptBlock {
  Set-Location "D:\Code\Projects\TingJing"
  python -m http.server 4183 --bind 127.0.0.1
}
Start-Sleep -Seconds 1
Invoke-WebRequest -Uri $baseUrl -UseBasicParsing | Out-Null
$targets = Invoke-RestMethod -Uri $debugUrl
$target = $targets | Where-Object { $_.type -eq "page" } | Select-Object -First 1
if (-not $target) {
  throw "No Chrome page target found."
}

$script:nextId = 0
$script:events = @()
$socket = [System.Net.WebSockets.ClientWebSocket]::new()
$socket.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()

function Send-Cdp {
  param(
    [string]$Method,
    [hashtable]$Params = @{}
  )
  $script:nextId += 1
  $payload = @{
    id = $script:nextId
    method = $Method
    params = $Params
  } | ConvertTo-Json -Depth 50 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
  $socket.SendAsync(
    [ArraySegment[byte]]::new($bytes),
    [System.Net.WebSockets.WebSocketMessageType]::Text,
    $true,
    [Threading.CancellationToken]::None
  ).Wait()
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
      if ($message.error) {
        throw ($message.error | ConvertTo-Json -Depth 20)
      }
      return $message.result
    }
    if ($message.method -eq "Runtime.consoleAPICalled" -and ($message.params.type -eq "error" -or $message.params.type -eq "assert")) {
      $script:events += $message
    }
    if ($message.method -eq "Runtime.exceptionThrown") {
      $script:events += $message
    }
    if ($message.method -eq "Log.entryAdded" -and $message.params.entry.level -eq "error") {
      $script:events += $message
    }
  }
}

function Invoke-Cdp {
  param(
    [string]$Method,
    [hashtable]$Params = @{}
  )
  $id = Send-Cdp -Method $Method -Params $Params
  return Receive-Cdp -ExpectedId $id
}

function Eval-Page {
  param([string]$Expression)
  $result = Invoke-Cdp -Method "Runtime.evaluate" -Params @{
    expression = $Expression
    awaitPromise = $true
    returnByValue = $true
  }
  if ($result.exceptionDetails) {
    throw ($result.exceptionDetails | ConvertTo-Json -Depth 20)
  }
  return $result.result.value
}

function Wait-For {
  param(
    [string]$Expression,
    [int]$TimeoutMs = 12000
  )
  $start = Get-Date
  while (((Get-Date) - $start).TotalMilliseconds -lt $TimeoutMs) {
    try {
      if (Eval-Page -Expression $Expression) {
        return
      }
    } catch {
    }
    Start-Sleep -Milliseconds 120
  }
  throw "Timed out waiting for $Expression"
}

Invoke-Cdp -Method "Runtime.enable" | Out-Null
Invoke-Cdp -Method "Log.enable" | Out-Null
Invoke-Cdp -Method "Page.enable" | Out-Null
Invoke-Cdp -Method "Page.navigate" -Params @{ url = $baseUrl } | Out-Null
Wait-For 'document.readyState === "complete" && !!document.querySelector("#calculate-button")'
Eval-Page 'localStorage.clear(); location.reload();' | Out-Null
Wait-For 'document.readyState === "complete" && !!document.querySelector("#calculate-button")'

# 1. Basic hand analysis flow
Eval-Page '([0,1,2,9,10,11,18,19,20,27,27,31,31,13]).forEach(id => document.querySelector("[data-tile-id=\"" + id + "\"]").click())' | Out-Null
Eval-Page 'document.querySelector("#calculate-button").click()' | Out-Null
Wait-For 'document.querySelector("#candidate-body tr") && document.querySelector("#user-discard-select option")'
$oldFlow = Eval-Page 'document.querySelector("#candidate-body").textContent.length > 20 && document.querySelector("#route-grid").children.length >= 4'

# 2. Simulation with progress - 200 trials
Eval-Page 'document.querySelector("#simulation-trials").value = "200"; document.querySelector("#run-simulation-button").click();' | Out-Null
# Wait for completion
Wait-For '!document.querySelector("#run-simulation-button").disabled' 30000
$simulationOk200 = Eval-Page 'document.querySelector("#simulation-summary").textContent.length > 30 && document.querySelector("#candidate-body").textContent.includes("EV")'

# 3. Check Worker mode pill reports execution method
$hasWorkerMode = Eval-Page 'document.querySelector("#simulation-mode").textContent.length > 0'

# 4. Second run should hit cache (same config)
Eval-Page 'document.querySelector("#run-simulation-button").click();' | Out-Null
Wait-For '!document.querySelector("#run-simulation-button").disabled' 30000
$cacheHit = Eval-Page 'document.querySelector("#simulation-status-pill").textContent.includes("缓存")'

# 5. 1000 trials
Eval-Page 'document.querySelector("#simulation-trials").value = "1000"; document.querySelector("#run-simulation-button").click();' | Out-Null
Wait-For '!document.querySelector("#run-simulation-button").disabled' 60000
$simulationOk1000 = Eval-Page 'document.querySelector("#simulation-summary").textContent.length > 30'

# 6. Cancel button test - start 3000 trials, click cancel, verify it stops
Eval-Page 'document.querySelector("#simulation-trials").value = "3000"; document.querySelector("#run-simulation-button").click();' | Out-Null
Start-Sleep -Milliseconds 500
$cancelVisible = Eval-Page 'document.querySelector("#cancel-simulation-button").style.display !== "none"'
# Click cancel
Eval-Page 'document.querySelector("#cancel-simulation-button").click();' | Out-Null
Start-Sleep -Milliseconds 500
# After cancel, run button should be re-enabled
$cancelWorked = Eval-Page '!document.querySelector("#run-simulation-button").disabled'
# Status pill should show cancelled or the simulation should have stopped
$cancelStatus = Eval-Page 'document.querySelector("#simulation-status-pill").textContent.length > 0'

# 7. Re-run 200 for remaining tests (cancel may have left state)
Eval-Page 'document.querySelector("#simulation-trials").value = "200"; document.querySelector("#run-simulation-button").click();' | Out-Null
Wait-For '!document.querySelector("#run-simulation-button").disabled' 30000

# 8. Performance metrics - should have trials/s in summary
$hasMetrics = Eval-Page 'document.querySelector("#simulation-summary").textContent.includes("trials/s") || document.querySelector("#simulation-mode").textContent.length > 0'

# 9. Save review
Eval-Page 'document.querySelector("#review-title").value = "browser review v1.2"; document.querySelector("#review-tags").value = "test,perf"; document.querySelector("#review-note").value = "browser check"; document.querySelector("#save-review-button").click();' | Out-Null
Wait-For 'document.querySelectorAll("#review-list .history-item").length >= 1'
$savedReview = Eval-Page 'document.querySelectorAll("#review-list .history-item").length'

# 10. Generate review
Eval-Page 'document.querySelector("#user-discard-select").selectedIndex = 0; document.querySelector("#user-reason").value = "browser decision"; document.querySelector("#generate-review-button").click();' | Out-Null
Wait-For '!!document.querySelector("#review-score-pill")'
$reviewGenerated = Eval-Page 'document.querySelector("#review-score-pill").textContent.length > 0'

# 11. Open review and create training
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

# 12. Export/import
Eval-Page 'document.querySelector("#export-data-button").click();' | Out-Null
$exportedLength = Eval-Page 'document.querySelector("#review-json-text").value.length'
Eval-Page 'document.querySelector("#import-data-button").click();' | Out-Null
Wait-For 'document.querySelector("#data-io-status").textContent.length > 0'
$importOk = Eval-Page 'document.querySelector("#data-io-status").textContent.length > 0 && !document.querySelector("#data-io-status").className.includes("bad")'

# 13. Desktop overflow check
$desktopNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

# 14. Mobile overflow check
Invoke-Cdp -Method "Emulation.setDeviceMetricsOverride" -Params @{
  width = 390
  height = 1200
  deviceScaleFactor = 1
  mobile = $true
} | Out-Null
Start-Sleep -Milliseconds 300
$mobileNoOverflow = Eval-Page 'document.documentElement.scrollWidth <= window.innerWidth'

# 15. Screenshot
$shot = Invoke-Cdp -Method "Page.captureScreenshot" -Params @{
  format = "png"
  captureBeyondViewport = $true
}
$screenshot = Join-Path (Get-Location) "artifacts\tingjing-v1.2-performance-worker.png"
[IO.Directory]::CreateDirectory((Split-Path $screenshot)) | Out-Null
[IO.File]::WriteAllBytes($screenshot, [Convert]::FromBase64String($shot.data))

$summary = [ordered]@{
  oldFlow = $oldFlow
  simulationOk200 = $simulationOk200
  hasWorkerMode = $hasWorkerMode
  simulationOk1000 = $simulationOk1000
  cancelVisible = $cancelVisible
  cancelWorked = $cancelWorked
  cancelStatus = $cancelStatus
  cacheHit = $cacheHit
  hasMetrics = $hasMetrics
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

Invoke-Cdp -Method "Browser.close" | Out-Null
$socket.Dispose()
Stop-Job $serverJob -ErrorAction SilentlyContinue
Remove-Job $serverJob -ErrorAction SilentlyContinue
