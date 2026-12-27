param(
    [int]$Iterations = 3,
    [switch]$DryRun,
    [string]$LeafPdfPath = "D:\Project\leafpdf\src-tauri\target\release\leaf-pdf.exe",
    [string]$PdfGearPath = "C:\Program Files\PDFgear\PDFgear.exe",
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class Win32Bench {
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }
}
"@

if ($DryRun) {
    $Iterations = 1
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
if ([string]::IsNullOrWhiteSpace($OutputDir)) {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $OutputDir = Join-Path $repoRoot "benchmarks\results\$stamp"
}
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

if (-not (Test-Path $LeafPdfPath)) {
    throw "LeafPDF executable not found at: $LeafPdfPath"
}
if (-not (Test-Path $PdfGearPath)) {
    throw "PDFgear executable not found at: $PdfGearPath"
}

$samples = @(
    @{ id = "small";  label = "Small (264 KB)";  path = (Join-Path $repoRoot "samples\sample-small-intisari.pdf") }
    @{ id = "medium"; label = "Medium (1.41 MB)"; path = (Join-Path $repoRoot "samples\sample-large-klasifikasi.pdf") }
    @{ id = "heavy";  label = "Heavy (17.97 MB)"; path = (Join-Path $repoRoot "samples\progit-benchmark.pdf") }
)
if ($DryRun) {
    $samples = @($samples[0], $samples[2])
}

foreach ($s in $samples) {
    if (-not (Test-Path $s.path)) {
        throw "Sample PDF missing: $($s.path)"
    }
}

function Get-AllProcessesMap {
    $map = @{}
    $children = @{}
    $procs = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
        $procId = [int]$p.ProcessId
        $ppid = [int]$p.ParentProcessId
        $map[$procId] = $p
        if (-not $children.ContainsKey($ppid)) {
            $children[$ppid] = New-Object System.Collections.Generic.List[int]
        }
        $children[$ppid].Add($procId)
    }
    return @{ Map = $map; Children = $children }
}

function Get-TrackedPids {
    param(
        [int]$RootPid,
        [string[]]$ExtraProcessNames,
        [int[]]$PreExistingExtraPids
    )
    $tree = Get-AllProcessesMap
    $visited = New-Object System.Collections.Generic.HashSet[int]
    $queue = New-Object System.Collections.Generic.Queue[int]

    if ($RootPid -gt 0 -and $tree.Map.ContainsKey($RootPid)) {
        [void]$visited.Add($RootPid)
        $queue.Enqueue($RootPid)
    }

    if ($ExtraProcessNames -and $ExtraProcessNames.Count -gt 0) {
        foreach ($kv in $tree.Map.GetEnumerator()) {
            $p = $kv.Value
            $baseName = [System.IO.Path]::GetFileNameWithoutExtension($p.Name)
            if ($ExtraProcessNames -contains $baseName) {
                $id = [int]$p.ProcessId
                if ($PreExistingExtraPids -notcontains $id -and $visited.Add($id)) {
                    $queue.Enqueue($id)
                }
            }
        }
    }

    while ($queue.Count -gt 0) {
        $curr = $queue.Dequeue()
        if ($tree.Children.ContainsKey($curr)) {
            foreach ($childId in $tree.Children[$curr]) {
                if ($visited.Add($childId)) {
                    $queue.Enqueue($childId)
                }
            }
        }
    }

    return @($visited)
}

function Sample-ProcessTree {
    param(
        [int]$RootPid,
        [string[]]$ExtraProcessNames,
        [int[]]$PreExistingExtraPids
    )
    $pids = Get-TrackedPids -RootPid $RootPid -ExtraProcessNames $ExtraProcessNames -PreExistingExtraPids $PreExistingExtraPids
    $wsBytes = [int64]0
    $privBytes = [int64]0
    $cpuSec = [double]0
    $count = 0
    $names = New-Object System.Collections.Generic.HashSet[string]

    foreach ($procId in $pids) {
        try {
            $proc = [System.Diagnostics.Process]::GetProcessById($procId)
            $wsBytes += $proc.WorkingSet64
            $privBytes += $proc.PrivateMemorySize64
            try { $cpuSec += $proc.TotalProcessorTime.TotalSeconds } catch {}
            [void]$names.Add($proc.ProcessName)
            $count++
        } catch {
            # Process exited mid-sample
        }
    }

    return [PSCustomObject]@{
        TimestampMs    = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        WorkingSetMB   = [math]::Round($wsBytes / 1MB, 2)
        PrivateBytesMB = [math]::Round($privBytes / 1MB, 2)
        CpuSeconds     = [math]::Round($cpuSec, 4)
        ProcessCount   = $count
        ProcessNames   = @($names)
    }
}

function Stop-TrackedTree {
    param(
        [int]$RootPid,
        [string[]]$ExtraProcessNames,
        [int[]]$PreExistingExtraPids
    )
    $pids = Get-TrackedPids -RootPid $RootPid -ExtraProcessNames $ExtraProcessNames -PreExistingExtraPids $PreExistingExtraPids
    foreach ($procId in $pids) {
        try {
            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        } catch {}
    }
    Start-Sleep -Milliseconds 600
}

function Clean-AppProcesses {
    param([string]$AppId)
    if ($AppId -eq "leafpdf") {
        Get-Process -Name "leaf-pdf" -ErrorAction SilentlyContinue | ForEach-Object {
            Stop-TrackedTree -RootPid $_.Id -ExtraProcessNames @() -PreExistingExtraPids @()
        }
    } else {
        foreach ($name in @("PDFgear", "PDFLauncher", "PDFMonitor")) {
            Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        }
    }
    Start-Sleep -Milliseconds 800
}

function Find-VisibleMainWindow {
    param(
        [int]$RootPid,
        [string[]]$ExtraProcessNames,
        [int[]]$PreExistingExtraPids
    )
    $pids = Get-TrackedPids -RootPid $RootPid -ExtraProcessNames $ExtraProcessNames -PreExistingExtraPids $PreExistingExtraPids
    foreach ($procId in $pids) {
        try {
            $proc = [System.Diagnostics.Process]::GetProcessById($procId)
            $proc.Refresh()
            if ($proc.MainWindowHandle -ne [IntPtr]::Zero -and [Win32Bench]::IsWindowVisible($proc.MainWindowHandle)) {
                return $proc.MainWindowHandle
            }
        } catch {}
    }
    return [IntPtr]::Zero
}

function Focus-WindowCenter {
    param([IntPtr]$Hwnd)
    if ($Hwnd -eq [IntPtr]::Zero) { return }
    [void][Win32Bench]::ShowWindow($Hwnd, 9) # SW_RESTORE
    [void][Win32Bench]::SetForegroundWindow($Hwnd)
    Start-Sleep -Milliseconds 200
    $rect = New-Object Win32Bench+RECT
    if ([Win32Bench]::GetWindowRect($Hwnd, [ref]$rect)) {
        $cx = [int](($rect.Left + $rect.Right) / 2)
        $cy = [int](($rect.Top + $rect.Bottom) / 2)
        [void][Win32Bench]::SetCursorPos($cx, $cy)
        [Win32Bench]::mouse_event([Win32Bench]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 40
        [Win32Bench]::mouse_event([Win32Bench]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 150
    }
}

function Run-LaunchAndIdle {
    param(
        [hashtable]$App,
        [int]$RunIndex
    )
    Clean-AppProcesses -AppId $App.id
    $preExtra = @()
    if ($App.extraNames.Count -gt 0) {
        $preExtra = @(Get-Process -Name $App.extraNames -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    }

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process -FilePath $App.exe -PassThru
    $hwnd = [IntPtr]::Zero
    while ($sw.ElapsedMilliseconds -lt 15000) {
        $hwnd = Find-VisibleMainWindow -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
        if ($hwnd -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 30
    }
    $timeToWindowMs = $sw.ElapsedMilliseconds
    try { [void]$proc.WaitForInputIdle(3000) } catch {}
    $timeToInputIdleMs = $sw.ElapsedMilliseconds

    # Wait for startup burst to settle
    Start-Sleep -Milliseconds 4000

    # Sample idle for 4 seconds (16 samples @ 250ms)
    $samples = @()
    $firstSample = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
    $samples += $firstSample
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Milliseconds 250
        $samples += Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
    }
    $lastSample = $samples[$samples.Count - 1]
    $elapsedSec = [math]::Max(0.1, ($lastSample.TimestampMs - $firstSample.TimestampMs) / 1000.0)
    $idleCpuPct = [math]::Round((($lastSample.CpuSeconds - $firstSample.CpuSeconds) / $elapsedSec) * 100.0, 2)

    $avgWs = [math]::Round(($samples | Measure-Object -Property WorkingSetMB -Average).Average, 2)
    $avgPriv = [math]::Round(($samples | Measure-Object -Property PrivateBytesMB -Average).Average, 2)
    $maxProcs = ($samples | Measure-Object -Property ProcessCount -Maximum).Maximum

    Stop-TrackedTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
    Clean-AppProcesses -AppId $App.id

    return [PSCustomObject]@{
        runIndex          = $RunIndex
        kind              = if ($RunIndex -eq 1) { "cold" } else { "warm" }
        timeToWindowMs    = $timeToWindowMs
        timeToInputIdleMs = $timeToInputIdleMs
        idleWorkingSetMB  = $avgWs
        idlePrivateMB     = $avgPriv
        idleCpuPct        = [math]::Max(0, $idleCpuPct)
        processCount      = $maxProcs
        processNames      = $lastSample.ProcessNames
    }
}

function Run-OpenDocument {
    param(
        [hashtable]$App,
        [hashtable]$SampleDoc,
        [int]$RunIndex,
        [bool]$IncludeScrollAndClose
    )
    Clean-AppProcesses -AppId $App.id
    $preExtra = @()
    if ($App.extraNames.Count -gt 0) {
        $preExtra = @(Get-Process -Name $App.extraNames -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    }

    $argString = "`"$($SampleDoc.path)`""
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $proc = Start-Process -FilePath $App.exe -ArgumentList $argString -PassThru

    $hwnd = [IntPtr]::Zero
    while ($sw.ElapsedMilliseconds -lt 15000) {
        $hwnd = Find-VisibleMainWindow -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
        if ($hwnd -ne [IntPtr]::Zero) { break }
        Start-Sleep -Milliseconds 30
    }
    $timeToWindowMs = $sw.ElapsedMilliseconds

    # Monitor until CPU settles (< 3% of 1 core for 3 consecutive 250ms ticks) after minimum 1.5s
    $prev = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
    $peakWs = $prev.WorkingSetMB
    $peakPriv = $prev.PrivateBytesMB
    $quietStreak = 0
    $settleMs = $null

    while ($sw.ElapsedMilliseconds -lt 20000) {
        Start-Sleep -Milliseconds 250
        $curr = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
        if ($curr.WorkingSetMB -gt $peakWs) { $peakWs = $curr.WorkingSetMB }
        if ($curr.PrivateBytesMB -gt $peakPriv) { $peakPriv = $curr.PrivateBytesMB }

        $dtSec = [math]::Max(0.05, ($curr.TimestampMs - $prev.TimestampMs) / 1000.0)
        $cpuPct = (($curr.CpuSeconds - $prev.CpuSeconds) / $dtSec) * 100.0

        if ($sw.ElapsedMilliseconds -ge 1500 -and $cpuPct -lt 3.0) {
            $quietStreak++
            if ($quietStreak -ge 3) {
                $settleMs = $sw.ElapsedMilliseconds - 750
                $prev = $curr
                break
            }
        } else {
            $quietStreak = 0
        }
        $prev = $curr
    }
    if ($null -eq $settleMs) { $settleMs = $sw.ElapsedMilliseconds }

    $loadedSample = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
    $loadCpuSeconds = $loadedSample.CpuSeconds

    $scrollResult = $null
    $afterCloseResult = $null

    if ($IncludeScrollAndClose -and $hwnd -ne [IntPtr]::Zero) {
        Focus-WindowCenter -Hwnd $hwnd
        $scrollStart = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
        $scrollPeakWs = $scrollStart.WorkingSetMB
        $scrollPeakPriv = $scrollStart.PrivateBytesMB

        $scrollSteps = if ($DryRun) { 12 } else { 30 }
        for ($k = 0; $k -lt $scrollSteps; $k++) {
            # Mouse wheel down (-360 = 3 notches) works reliably in both PDF.js and PDFgear
            [Win32Bench]::mouse_event([Win32Bench]::MOUSEEVENTF_WHEEL, 0, 0, 4294966936, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 120
            if (($k % 3) -eq 0) {
                $s = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
                if ($s.WorkingSetMB -gt $scrollPeakWs) { $scrollPeakWs = $s.WorkingSetMB }
                if ($s.PrivateBytesMB -gt $scrollPeakPriv) { $scrollPeakPriv = $s.PrivateBytesMB }
            }
        }
        Start-Sleep -Milliseconds 500
        $scrollEnd = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
        if ($scrollEnd.WorkingSetMB -gt $scrollPeakWs) { $scrollPeakWs = $scrollEnd.WorkingSetMB }
        if ($scrollEnd.PrivateBytesMB -gt $scrollPeakPriv) { $scrollPeakPriv = $scrollEnd.PrivateBytesMB }

        $scrollDurSec = [math]::Max(0.1, ($scrollEnd.TimestampMs - $scrollStart.TimestampMs) / 1000.0)
        $scrollCpuDelta = [math]::Max(0, $scrollEnd.CpuSeconds - $scrollStart.CpuSeconds)

        $scrollResult = [PSCustomObject]@{
            steps          = $scrollSteps
            peakWorkingSetMB = $scrollPeakWs
            peakPrivateMB    = $scrollPeakPriv
            cpuSeconds       = [math]::Round($scrollCpuDelta, 3)
            avgCpuPct        = [math]::Round(($scrollCpuDelta / $scrollDurSec) * 100.0, 2)
        }

        # Close active document tab via Ctrl+W and measure memory recovery
        [System.Windows.Forms.SendKeys]::SendWait("^w")
        Start-Sleep -Milliseconds 4000
        $afterClose = Sample-ProcessTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
        $afterCloseResult = [PSCustomObject]@{
            workingSetMB   = $afterClose.WorkingSetMB
            privateBytesMB = $afterClose.PrivateBytesMB
            processCount   = $afterClose.ProcessCount
        }
    }

    Stop-TrackedTree -RootPid $proc.Id -ExtraProcessNames $App.extraNames -PreExistingExtraPids $preExtra
    Clean-AppProcesses -AppId $App.id

    return [PSCustomObject]@{
        runIndex          = $RunIndex
        docId             = $SampleDoc.id
        timeToWindowMs    = $timeToWindowMs
        timeToCpuSettleMs = $settleMs
        loadedWorkingSetMB = $loadedSample.WorkingSetMB
        loadedPrivateMB    = $loadedSample.PrivateBytesMB
        peakWorkingSetMB   = $peakWs
        peakPrivateMB      = $peakPriv
        loadCpuSeconds     = $loadCpuSeconds
        processCount       = $loadedSample.ProcessCount
        scroll             = $scrollResult
        afterClose         = $afterCloseResult
    }
}

# Collect system metadata & storage footprint
$cpuInfo = Get-CimInstance Win32_Processor | Select-Object -First 1
$osInfo  = Get-CimInstance Win32_OperatingSystem
$csInfo  = Get-CimInstance Win32_ComputerSystem

$leafExeBytes = (Get-Item $LeafPdfPath).Length
$pdfGearExeBytes = (Get-Item $PdfGearPath).Length
$pdfGearDirBytes = (Get-ChildItem (Split-Path $PdfGearPath -Parent) -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum

$apps = @(
    @{ id = "leafpdf"; name = "LeafPDF 0.1.0"; exe = $LeafPdfPath; extraNames = @("leaf-pdf") }
    @{ id = "pdfgear"; name = "PDFgear 3.0.2"; exe = $PdfGearPath; extraNames = @("PDFgear", "PDFLauncher", "PDFMonitor") }
)

$results = [ordered]@{
    metadata = [ordered]@{
        timestampUtc    = (Get-Date).ToUniversalTime().ToString("o")
        dryRun          = [bool]$DryRun
        iterations      = $Iterations
        cpu             = $cpuInfo.Name.Trim()
        logicalCores    = $cpuInfo.NumberOfLogicalProcessors
        totalRamGB      = [math]::Round($csInfo.TotalPhysicalMemory / 1GB, 2)
        os              = "$($osInfo.Caption) ($($osInfo.Version))"
    }
    storage = [ordered]@{
        leafpdf = [ordered]@{
            executableMB = [math]::Round($leafExeBytes / 1MB, 2)
            installDirMB = [math]::Round($leafExeBytes / 1MB, 2)
            note         = "Single Tauri v2 release binary (uses system WebView2)"
        }
        pdfgear = [ordered]@{
            executableMB = [math]::Round($pdfGearExeBytes / 1MB, 2)
            installDirMB = [math]::Round($pdfGearDirBytes / 1MB, 2)
            note         = "Full installation folder at C:\Program Files\PDFgear"
        }
    }
    samples = @($samples | ForEach-Object {
        [ordered]@{
            id     = $_.id
            label  = $_.label
            sizeMB = [math]::Round((Get-Item $_.path).Length / 1MB, 2)
        }
    })
    runs = [ordered]@{
        leafpdf = [ordered]@{ launchIdle = @(); openDocs = @() }
        pdfgear = [ordered]@{ launchIdle = @(); openDocs = @() }
    }
}

Write-Host "=== LeafPDF vs PDFgear Benchmark ($Iterations iteration(s), DryRun=$DryRun) ==="
Write-Host "Output: $OutputDir"

foreach ($app in $apps) {
    Write-Host "`n--- Testing $($app.name) : Launch & Idle ---"
    for ($i = 1; $i -le $Iterations; $i++) {
        Write-Host "  [Launch/Idle] Run $i/$Iterations..."
        $r = Run-LaunchAndIdle -App $app -RunIndex $i
        $results.runs[$app.id].launchIdle += $r
        Write-Host "    Window=$($r.timeToWindowMs)ms | IdleWS=$($r.idleWorkingSetMB)MB | IdlePriv=$($r.idlePrivateMB)MB | IdleCPU=$($r.idleCpuPct)% | Procs=$($r.processCount)"
    }

    foreach ($doc in $samples) {
        $doScroll = ($doc.id -eq "heavy")
        Write-Host "--- Testing $($app.name) : Open $($doc.label) (ScrollTest=$doScroll) ---"
        for ($i = 1; $i -le $Iterations; $i++) {
            Write-Host "  [Open $($doc.id)] Run $i/$Iterations..."
            $r = Run-OpenDocument -App $app -SampleDoc $doc -RunIndex $i -IncludeScrollAndClose $doScroll
            $results.runs[$app.id].openDocs += $r
            $scrollInfo = if ($r.scroll) { " | ScrollPeakWS=$($r.scroll.peakWorkingSetMB)MB ScrollCPU=$($r.scroll.cpuSeconds)s | AfterCloseWS=$($r.afterClose.workingSetMB)MB" } else { "" }
            Write-Host "    Window=$($r.timeToWindowMs)ms | Settle=$($r.timeToCpuSettleMs)ms | LoadedWS=$($r.loadedWorkingSetMB)MB | PeakWS=$($r.peakWorkingSetMB)MB$scrollInfo"
        }
    }
}

$rawPath = Join-Path $OutputDir "raw.json"
$results | ConvertTo-Json -Depth 8 | Set-Content -Path $rawPath -Encoding UTF8
Write-Host "`nSaved raw benchmark data to: $rawPath"
