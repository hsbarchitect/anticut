# AntiCut Kurulum Scripti
# CorelDRAW 2020-2025 uyumlu
# PowerShell olarak calistirin: .\install.ps1

param(
    [string]$CorelVersion = "auto",
    [switch]$Uninstall
)

$AppVersion = "1.0.0"
$InstallerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir   = Split-Path -Parent $InstallerDir
$MacroFile    = Join-Path $ProjectDir "src\macro\AntiCut.bas"

# CorelDRAW GMS dizinleri (surum bazli)
$GmsPaths = @{
    "2025" = "$env:APPDATA\Corel\CorelDRAW Graphics Suite 2025\Draw\GMS"
    "2024" = "$env:APPDATA\Corel\CorelDRAW Graphics Suite 2024\Draw\GMS"
    "2023" = "$env:APPDATA\Corel\CorelDRAW Graphics Suite 2023\Draw\GMS"
    "2022" = "$env:APPDATA\Corel\CorelDRAW Graphics Suite 2022\Draw\GMS"
    "2021" = "$env:APPDATA\Corel\CorelDRAW Graphics Suite 2021\Draw\GMS"
    "2020" = "$env:APPDATA\Corel\CorelDRAW Graphics Suite 2020\Draw\GMS"
}

Write-Host ""
Write-Host "  ============================================" -ForegroundColor Cyan
Write-Host "  AntiCut v$AppVersion - CorelDRAW Nesting Plugin" -ForegroundColor White
Write-Host "  ============================================" -ForegroundColor Cyan
Write-Host ""

# -- Detect installed CorelDRAW versions ----------------------
$installedVersions = @()
foreach ($ver in $GmsPaths.Keys) {
    $gmsPath = $GmsPaths[$ver]
    $parentDir = Split-Path -Parent $gmsPath
    if (Test-Path $parentDir) {
        $installedVersions += $ver
        Write-Host "  [OK] CorelDRAW $ver bulundu" -ForegroundColor Green
    }
}

if ($installedVersions.Count -eq 0) {
    Write-Host "  [HATA] Hicbir CorelDRAW kurulumu bulunamadi!" -ForegroundColor Red
    Write-Host "    Desteklenen surumler: 2020, 2021, 2022, 2023, 2024, 2025" -ForegroundColor Yellow
    exit 1
}

Write-Host ""

if ($Uninstall) {
    # -- Uninstall ---------------------------------------------
    Write-Host "  Kaldirma islemi basliyor..." -ForegroundColor Yellow
    foreach ($ver in $installedVersions) {
        $target = Join-Path $GmsPaths[$ver] "AntiCut.bas"
        if (Test-Path $target) {
            Remove-Item $target -Force
            Write-Host "  [OK] CorelDRAW $ver - AntiCut.bas kaldirildi" -ForegroundColor Green
        }
    }
    # Remove registry key
    Remove-ItemProperty -Path "HKCU:\SOFTWARE\AntiCut" -Name "InstallPath" -ErrorAction SilentlyContinue
    Remove-Item -Path "HKCU:\SOFTWARE\AntiCut" -Force -ErrorAction SilentlyContinue
    Write-Host ""
    Write-Host "  AntiCut basariyla kaldirildi." -ForegroundColor Cyan
    exit 0
}

# -- Install Macro ---------------------------------------------
Write-Host "  Macro dosyasi kurulumu:" -ForegroundColor White
foreach ($ver in $installedVersions) {
    $gmsDir = $GmsPaths[$ver]

    # Create GMS directory if missing
    if (-not (Test-Path $gmsDir)) {
        New-Item -ItemType Directory -Path $gmsDir -Force | Out-Null
    }

    $target = Join-Path $gmsDir "AntiCut.bas"
    Copy-Item -Path $MacroFile -Destination $target -Force

    if (Test-Path $target) {
        Write-Host "  [OK] CorelDRAW $ver - AntiCut.bas kuruldu" -ForegroundColor Green
        Write-Host "      $target" -ForegroundColor DarkGray
    } else {
        Write-Host "  [HATA] CorelDRAW $ver - Kopyalama basarisiz!" -ForegroundColor Red
    }
}

# -- Register Install Path -------------------------------------
$installPath = $ProjectDir
try {
    if (-not (Test-Path "HKCU:\SOFTWARE\AntiCut")) {
        New-Item -Path "HKCU:\SOFTWARE\AntiCut" -Force -ErrorAction Stop | Out-Null
    }
    Set-ItemProperty -Path "HKCU:\SOFTWARE\AntiCut" -Name "InstallPath" -Value $installPath -ErrorAction Stop | Out-Null
    Write-Host ""
    Write-Host "  [OK] Registry kaydi olusturuldu (HKCU)" -ForegroundColor Green
} catch {
    Write-Host ""
    Write-Host "  [UYARI] Registry yazilamadi: $_" -ForegroundColor Yellow
}

# -- Python Check ----------------------------------------------
Write-Host ""
Write-Host "  Python kontrolu:" -ForegroundColor White
$pythonFound = $false
foreach ($cmd in @("python", "python3")) {
    try {
        $ver = & $cmd --version 2>&1
        if ($ver -match "Python 3") {
            Write-Host "  [OK] $ver bulundu" -ForegroundColor Green
            Write-Host "    Bagimliliklari yukluyorum..." -ForegroundColor DarkGray
            & $cmd -m pip install -r (Join-Path $ProjectDir "src\engine\requirements.txt") --quiet
            Write-Host "  [OK] Shapely and NumPy yuklendi" -ForegroundColor Green
            $pythonFound = $true
            break
        }
    } catch { }
}

if (-not $pythonFound) {
    Write-Host "  [UYARI] Python bulunamadi! Bounding Box modu kullanilacak." -ForegroundColor Yellow
    Write-Host "    True Shape Nesting icin Python 3.10+ kurun:" -ForegroundColor DarkGray
    Write-Host "    https://www.python.org/downloads/" -ForegroundColor DarkGray
}

# -- Done ------------------------------------------------------
Write-Host ""
Write-Host "  ============================================" -ForegroundColor Cyan
Write-Host "  [OK] Kurulum tamamlandi!" -ForegroundColor Green
Write-Host ""
Write-Host "  Kullanim:" -ForegroundColor White
Write-Host "  1. CorelDRAW'i acin" -ForegroundColor DarkGray
Write-Host "  2. Tools > Macros > Macro Manager > AntiCut" -ForegroundColor DarkGray
Write-Host "  3. Sekilleri secin ve AntiCut_OpenNesting'i calistirin" -ForegroundColor DarkGray
Write-Host "  ============================================" -ForegroundColor Cyan
Write-Host ""
