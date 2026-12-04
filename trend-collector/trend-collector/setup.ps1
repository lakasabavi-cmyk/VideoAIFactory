# Cai dat Trend Collector tren may Windows
# Chay bang PowerShell trong thu muc trend-collector: .\setup.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here

Write-Host "1) Cai thu vien requests..."
python -m pip install --quiet requests

Write-Host "2) Dat bien moi truong YOUTUBE_API_KEY (de trong neu chua co key)..."
$key = Read-Host "Dan YouTube API key (Enter de bo qua)"
if ($key) {
    [Environment]::SetEnvironmentVariable("YOUTUBE_API_KEY", $key, "User")
    $env:YOUTUBE_API_KEY = $key
    Write-Host "   Da luu key vao bien moi truong User."
}

Write-Host "3) Chay thu thap lan dau..."
python -m trend_collector collect
python -m trend_collector top --limit 10

Write-Host "4) Tao lich chay moi ngay 07:00..."
$action = New-ScheduledTaskAction -Execute "python" -Argument "-m trend_collector collect" -WorkingDirectory $here
$trigger = New-ScheduledTaskTrigger -Daily -At 7:00AM
Register-ScheduledTask -TaskName "TrendCollectorDaily" -Action $action -Trigger $trigger -Force | Out-Null
Write-Host "   Da tao Task Scheduler: TrendCollectorDaily 07:00 moi ngay."

Write-Host ""
Write-Host "Xong. Trong VideoAIFactory -> Cai dat -> Kho trend, dan duong dan thu muc nay:"
Write-Host "   $here"
