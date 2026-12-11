# 同步 BGI「桌面分身」(ChildSession) 的上游改动。
#
# 桌面分身是从 better-genshin-impact 复刻过来的，上游改动集中在少数几个路径。
# 这个脚本只做一件事：把「锚点之后动过桌面分身相关文件的提交」列出来，并给出
# BGI 文件 → 本仓库文件的对应清单，避免每次同步都去通读上游仓库。
#
# 用法：
#   pwsh scripts/sync_bgi_child_session.ps1
#   pwsh scripts/sync_bgi_child_session.ps1 -Anchor 4118e28
#   pwsh scripts/sync_bgi_child_session.ps1 -RefRoot D:\ref\bgi -Clone
#
# 前置：本地有一份 BGI 的 partial clone（见 docs/zh-cn/develop/child-session.md）。
# 缺 clone 时加 -Clone 会自动建一份（--filter=blob:none --no-checkout + 稀疏检出）。

[CmdletBinding()]
param(
    # BGI 克隆目录。默认放在本仓库**同级**的 _ref\bgi（不在仓库内，避免被 git 跟踪）。
    # 省略时按「仓库上一级\_ref\bgi」→「仓库内\_ref\bgi」的顺序找已存在的克隆。
    [string]$RefRoot,

    # 当前对齐的上游锚点。改了锚点记得同步更新开发文档里的值。
    [string]$Anchor = '5d99958',

    # 上游分支/引用。
    [string]$Upstream = 'HEAD',

    # 缺少 clone 时是否自动创建。
    [switch]$Clone,

    # 只列提交，不打印 diff 统计。
    [switch]$NoDiff
)

$ErrorActionPreference = 'Stop'

# 桌面分身相关的上游路径（新增/移动这些文件时，这里也要跟着改）。
$Pathspec = @(
    'BetterGenshinImpact/Service/ChildSession'
    'BetterGenshinImpact/View/Controls/ChildSession'
    'BetterGenshinImpact/View/Windows/ChildSessionWindow.xaml'
    'BetterGenshinImpact/View/Windows/ChildSessionWindow.xaml.cs'
    'BetterGenshinImpact/View/Windows/ChildSessionDiagnosticsWindow.xaml'
    'BetterGenshinImpact/View/Windows/ChildSessionDiagnosticsWindow.xaml.cs'
    'BetterGenshinImpact/ViewModel/Windows/ChildSessionWindowViewModel.cs'
    'BetterGenshinImpact/ViewModel/Windows/ChildSessionDiagnosticsWindowViewModel.cs'
    'BetterGenshinImpact/Core/Config/ChildSessionConfig.cs'
    'Test/BetterGenshinImpact.UnitTest/CoreTests/ChildSessionTests'
)

# 上游文件 → 本仓库文件。新增模块时在这里补一行。
$Mapping = [ordered]@{
    'ChildSessionNativeMethods.cs'            = 'client/src-tauri/src/child_session/native.rs'
    'ChildSessionServiceNativeMethods.cs'     = 'client/src-tauri/src/child_session/service_native.rs'
    'RdpActiveXHost.cs'                       = 'client/src-tauri/src/child_session/rdp_host.rs'
    'ChildSessionProcessLauncher.cs'          = 'client/src-tauri/src/child_session/launcher.rs'
    'ChildSessionCredentialStore.cs'          = 'client/src-tauri/src/child_session/credential.rs'
    'ChildSessionEnvironmentCheck.cs'         = 'client/src-tauri/src/child_session/environment.rs'
    'ChildSessionEnvironmentFixer.cs'         = 'client/src-tauri/src/child_session/fixer.rs'
    'ChildSessionService.cs'                  = 'client/src-tauri/src/child_session/mod.rs'
    'ChildSessionConfig.cs'                   = 'client/src-tauri/src/child_session/mod.rs（Options）'
    'ChildSessionWindowViewModel.cs'          = 'client/src-tauri/src/commands/child_session.rs + client/src/components/ChildSessionApp.tsx'
    'ChildSessionWindow.xaml'                 = 'client/src/components/ChildSessionApp.tsx'
    'ChildSessionDiagnosticsWindowViewModel.cs' = 'client/src/components/ChildSessionDiagnosticsApp.tsx'
    'ChildSessionDiagnosticsWindow.xaml'      = 'client/src/components/ChildSessionDiagnosticsApp.tsx'
    'multi-instance-ipc.md'                   = 'client/src-tauri/src/child_session/ipc.rs'
}

function Resolve-Git {
    # 本机 PATH 上没有 git 时，回落到工作台的部署目录。
    $git = Get-Command git -ErrorAction SilentlyContinue
    if ($git) { return $git.Source }
    $fallback = 'E:\bot\workbench\environment\cli\git\cmd\git.exe'
    if (Test-Path $fallback) { return $fallback }
    throw '找不到 git：请把 git 加入 PATH，或修改本脚本里的回落路径。'
}

$git = Resolve-Git

if (-not $RefRoot) {
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $candidates = @(
        (Join-Path (Split-Path -Parent $repoRoot) '_ref\bgi')
        (Join-Path $repoRoot '_ref\bgi')
    )
    $RefRoot = $candidates | Where-Object { Test-Path (Join-Path $_ '.git') } | Select-Object -First 1
    if (-not $RefRoot) { $RefRoot = $candidates[0] }
}

if (-not (Test-Path (Join-Path $RefRoot '.git'))) {
    if (-not $Clone) {
        throw "没有找到 BGI 克隆：$RefRoot。先按 docs/zh-cn/develop/child-session.md 建一份，或加 -Clone。"
    }

    Write-Host "创建 BGI partial clone：$RefRoot" -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $RefRoot) | Out-Null
    & $git clone --filter=blob:none --no-checkout https://github.com/babalae/better-genshin-impact.git $RefRoot
    if ($LASTEXITCODE -ne 0) { throw '克隆失败。' }

    # 本机 schannel 对 github.com 握手不稳定，partial clone 必须能按需取 blob。
    & $git -C $RefRoot config http.sslBackend openssl
    & $git -C $RefRoot sparse-checkout init --no-cone
    & $git -C $RefRoot sparse-checkout set '/BetterGenshinImpact/**/*.cs' '/BetterGenshinImpact/**/*.xaml' '/Docs/**/*.md' '/Test/**/*.cs'
    & $git -C $RefRoot checkout
}

Write-Host "BGI 克隆：$RefRoot" -ForegroundColor DarkGray
Write-Host "锚点：$Anchor → $Upstream" -ForegroundColor DarkGray

$commits = & $git -C $RefRoot log --oneline "$Anchor..$Upstream" -- $Pathspec
if ($LASTEXITCODE -ne 0) {
    throw "取提交失败：检查锚点 $Anchor 是否存在。"
}

if (-not $commits) {
    Write-Host ''
    Write-Host '锚点之后桌面分身相关文件没有新提交。' -ForegroundColor Green
} else {
    Write-Host ''
    Write-Host "锚点之后有 $(@($commits).Count) 个提交动过桌面分身：" -ForegroundColor Yellow
    $commits | ForEach-Object { Write-Host "  $_" }

    if (-not $NoDiff) {
        Write-Host ''
        Write-Host '改动文件统计：' -ForegroundColor Yellow
        & $git -C $RefRoot diff --stat "$Anchor..$Upstream" -- $Pathspec
    }
}

Write-Host ''
Write-Host '上游文件 → 本仓库文件：' -ForegroundColor Cyan
foreach ($key in $Mapping.Keys) {
    Write-Host ("  {0,-42} {1}" -f $key, $Mapping[$key])
}

Write-Host ''
Write-Host '同步完记得把本脚本与 docs/zh-cn/develop/child-session.md 里的锚点一起更新。' -ForegroundColor DarkGray
