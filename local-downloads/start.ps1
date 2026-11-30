param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$state = Join-Path $env:LOCALAPPDATA 'Flixhome\Downloads'
$web = 'http://127.0.0.1:3000'
$worker = 'http://127.0.0.1:8766'
$mutex = [Threading.Mutex]::new($false, 'Local\FlixhomeDownloadsLauncher')
$ownsMutex = $false

function Read-Health($url, $headers = @{}) {
    try { Invoke-RestMethod -UseBasicParsing -Uri $url -Headers $headers -TimeoutSec 2 }
    catch { $null }
}

function Start-LocalProcess($name, $executable, $arguments, $directory, [int]$port, [scriptblock]$ready) {
    if (& $ready) { return }
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
        throw "Porta $port ocupada por outro servico. Feche o processo correspondente antes de iniciar."
    }
    $options = @{
        FilePath = $executable
        ArgumentList = $arguments
        WorkingDirectory = $directory
        WindowStyle = 'Hidden'
        PassThru = $true
        RedirectStandardOutput = Join-Path $state "$name.log"
        RedirectStandardError = Join-Path $state "$name-error.log"
    }
    $process = Start-Process @options
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    do {
        if (& $ready) { return }
        if ($process.HasExited) { break }
        Start-Sleep -Milliseconds 450
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "$name nao ficou disponivel. Consulte os logs em $state."
}

try {
    try { $ownsMutex = $mutex.WaitOne(15000) }
    catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) { Write-Host 'O Flixhome ja esta iniciando em outra janela.'; exit 0 }

    $node = Get-Command node.exe -ErrorAction SilentlyContinue
    $python = Get-Command py.exe -ErrorAction SilentlyContinue
    if (-not $node) { throw 'Node.js nao encontrado. Instale o Node.js 20 ou superior.' }
    if (-not $python) { throw 'Python nao encontrado. Instale Python 3.10 ou superior com o inicializador py.' }
    & $python.Source -3 -c 'import sys; sys.exit(sys.version_info < (3, 10))'
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.10 ou superior nao encontrado pelo inicializador py.' }
    & $node.Source -e 'process.exit(parseInt(process.versions.node) < 20 ? 1 : 0)'
    if ($LASTEXITCODE -ne 0) { throw 'Instale o Node.js 20 ou superior.' }

    $visual = $env:GOANIME_VISUAL_HOME
    if (-not $visual) { $visual = Join-Path $env:USERPROFILE 'GoAnimeVisual' }
    $fixed = Join-Path $visual 'bin\goanime-fixed.exe'
    $installed = Join-Path $env:LOCALAPPDATA 'Programs\GoAnime\goanime.exe'
    if (-not (Test-Path -LiteralPath $fixed -PathType Leaf) -and -not (Test-Path -LiteralPath $installed -PathType Leaf)) {
        throw "GoAnime nao encontrado em $fixed ou $installed."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $backend 'node_modules\ffprobe-static\bin\win32\x64\ffprobe.exe'))) {
        throw 'ffprobe nao encontrado. Execute npm ci na pasta backend.'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $frontend 'node_modules\next\dist\bin\next'))) {
        throw 'Next.js nao encontrado. Execute npm ci na pasta frontend.'
    }

    [IO.Directory]::CreateDirectory($state) | Out-Null
    $keyPath = Join-Path $state 'worker.key'
    if (-not (Test-Path -LiteralPath $keyPath)) {
        $random = [byte[]]::new(32)
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($random) } finally { $rng.Dispose() }
        [IO.File]::WriteAllText($keyPath, [Convert]::ToBase64String($random))
    }
    $env:FLIXHOME_DOWNLOADS_KEY = [IO.File]::ReadAllText($keyPath).Trim()
    if ($env:FLIXHOME_DOWNLOADS_KEY -notmatch '^[A-Za-z0-9+/]{43}=$') { throw "Chave local invalida em $keyPath." }
    $workerHeaders = @{ 'X-Flixhome-Worker' = $env:FLIXHOME_DOWNLOADS_KEY }
    $webHeaders = @{ 'X-Flixhome-Downloads' = '1' }
    $env:FLIXHOME_LOCAL_API = '1'
    $env:PORT = '3001'
    $env:FRONTEND_URL = $web

    $apiReady = {
        $health = Read-Health 'http://127.0.0.1:3001/api/health'
        $health.service -eq 'flixhome-api' -and $health.status -eq 'ok'
    }
    if (-not (& $apiReady)) {
        Push-Location $backend
        try {
            & $node.Source -e "require('dotenv').config(); process.exit(['SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE_ANON_KEY','JWT_SECRET'].every(key => process.env[key]) ? 0 : 1)"
            $configured = $LASTEXITCODE -eq 0
            if (-not $env:TMDB_API_KEY) {
                $env:TMDB_API_KEY = & $node.Source -e "require('dotenv').config(); process.stdout.write(process.env.TMDB_API_KEY || '')"
            }
        } finally { Pop-Location }
        if ($configured) {
            Start-LocalProcess 'backend' $node.Source 'src/index.js' $backend 3001 $apiReady
        } else {
            Write-Host '[AVISO] A API principal do Flixhome requer credenciais locais do Supabase/JWT. A fila de downloads e publicacao inicia separadamente.'
        }
    }

    Start-LocalProcess 'worker' $python.Source '-3 app.py' $PSScriptRoot 8766 {
        (Read-Health "$worker/api/health" $workerHeaders).ok -eq $true
    }
    Start-LocalProcess 'frontend' $node.Source 'node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3000' $frontend 3000 {
        (Read-Health "$web/local-downloads-api/health" $webHeaders).ok -eq $true
    }
    Write-Host "Flixhome Downloads disponivel em $web/downloads"
    if (-not $NoBrowser) { Start-Process "$web/downloads" }
} catch {
    Write-Host "[ERRO] $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
