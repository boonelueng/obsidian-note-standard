<#
.SYNOPSIS
  obsidianDSH 库的笔记规范校验器。

.DESCRIPTION
  按 ~/.dsh/skills/obsidian-note-standard/SKILL.md 的规则检查一个 Obsidian 库。

  分两类问题：
    硬错误（ERROR）—— 一定坏，会让 Obsidian 读不到或链接失效。永远计入退出码。
        BOM、U+FFFD、`[[X|Y]]` 被写成 `[[X\|Y]]`、根目录零散文件、
        同名笔记、分类登记表里脱表格的孤行。
    软问题（WARN）—— 规范债。默认只提示，加 -Strict 才计入退出码。
        缺 frontmatter、缺 title/created/tags、created 格式、tags 非 inline 数组或为空、wikilink 解析不到、索引登记缺回链、up/supersedes 未成对。

  退出码 = 计入的错误条数（0 通过）。

.PARAMETER VaultPath
  库根目录，默认 $env:OBSIDIAN_VAULT；未设置时用示例值 E:\obsidian\A_vault（仅作兜底，建议显式传 -VaultPath 或设环境变量）。

.PARAMETER Note
  只校验指定的单篇笔记（相对库根或绝对路径）。用于交付前自检，隐含 -Strict。

.PARAMETER Strict
  把软问题也当错误，退出码非 0。全库巡检时慎用（历史债会很吵）。

.PARAMETER ExemptDirs
  完全跳过的目录名（库内嵌的代码工程）。默认 dsh-projects、alimama-cli、DSH of blibli。
  另自动跳过所有隐藏目录（.git / .agents / .claude / .dsh 等）与名字含「工作区 / 工作台」的目录——
  实测这些目录装的是嵌入式代码工程与 skill 副本，笔记名大量重复，不属于笔记库本体。

.PARAMETER Quiet
  只输出结论行与错误明细。

.EXAMPLE
  # 全库巡检（历史债只提示）。本机只有 Windows PowerShell 5.1，没有 pwsh 7。
  powershell.exe -NoProfile -File check-note.ps1

.EXAMPLE
  # 交付前：只验刚写的那篇，严格模式
  powershell.exe -NoProfile -File check-note.ps1 -Note '10-AI 基础\KV Cache 是什么.md'

.EXAMPLE
  # 全库严格模式
  powershell.exe -NoProfile -File check-note.ps1 -Strict
#>
[CmdletBinding()]
param(
    [string]$VaultPath = $(if ($env:OBSIDIAN_VAULT) { $env:OBSIDIAN_VAULT } else { 'E:\obsidian\A_vault' }),
    [string]$Note,
    [switch]$Strict,
    [string[]]$ExemptDirs = @('dsh-projects', 'alimama-cli', 'DSH of blibli'),
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$errors = New-Object System.Collections.Generic.List[string]
$warns  = New-Object System.Collections.Generic.List[string]

function Add-Err ([string]$msg) { [void]$script:errors.Add($msg) }
function Add-Soft ([string]$msg) {
    if ($Strict) { [void]$script:errors.Add($msg + '  [strict]') }
    else { [void]$script:warns.Add($msg) }
}
function Say ([string]$msg) { if (-not $Quiet) { Write-Host $msg } }

if (-not (Test-Path -LiteralPath $VaultPath -PathType Container)) {
    Write-Host "FAIL 库不存在: $VaultPath" -ForegroundColor Red
    exit 1
}
$root = (Resolve-Path -LiteralPath $VaultPath).ProviderPath
$relOf = { param($p) $p.Substring($root.Length).TrimStart('\', '/') }

if ($Note) { $Strict = $true }

Say "== 校验 $root"

# ---------- 收集 ----------
$skipDirs = @('.git', '.obsidian', 'node_modules', '.trash', 'release', 'dist', 'build') + $ExemptDirs
# $ErrorActionPreference='Stop' 下，任何一个无权限子目录都会让 Get-ChildItem 直接终止整个巡检。
# 这里兜住：失败时明确输出 FAIL 与原因并退出 1，而不是抛一堆红色堆栈。
try {
    $allFiles = Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction Stop | Where-Object {
        $parts = ((& $relOf $_.FullName) -split '[\\/]')
        foreach ($p in $parts) {
            if ($skipDirs -contains $p) { return $false }
            # 隐藏目录（.agents / .claude / .dsh / .claudian ...）与内嵌代码工程不是笔记库本体
            if ($p.StartsWith('.')) { return $false }
            # 名字含「工作区 / 工作台」的是嵌在库里的项目工程，里面的 md 是代码文档，按 [[短名]] 会大量重名
            if ($p -like '*工作区*' -or $p -like '*工作台*') { return $false }
        }
        $true
    }
}
catch {
    Write-Host "FAIL 遍历库目录失败: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "     库路径: $root" -ForegroundColor Red
    Write-Host "     常见原因: 某个子目录没有读取权限（ACL / 被占用 / 符号链接指向不可达位置）" -ForegroundColor Red
    exit 1
}
$allNotes = @($allFiles | Where-Object { $_.Extension -eq '.md' })

$notes = $allNotes
if ($Note) {
    $target = if ([System.IO.Path]::IsPathRooted($Note)) { $Note } else { Join-Path $root $Note }
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
        Write-Host "FAIL 找不到笔记: $Note" -ForegroundColor Red
        exit 1
    }
    $full = (Resolve-Path -LiteralPath $target).ProviderPath
    $notes = @($allNotes | Where-Object { $_.FullName -eq $full })
    if ($notes.Count -eq 0) {
        Write-Host "FAIL 该笔记在库内、且不在跳过目录中: $Note" -ForegroundColor Red
        exit 1
    }
    Say "   单篇模式（严格）：$(& $relOf $full)"
}
if ($allNotes.Count -eq 0) { Write-Host "FAIL 库里没有 .md 文件" -ForegroundColor Red; exit 1 }
Say "   笔记 $($allNotes.Count) 篇（本次检查 $($notes.Count) 篇）"

# ---------- 预扫：正文 + frontmatter + 名字/别名索引 ----------
$read = { param($f) [System.IO.File]::ReadAllText($f, [System.Text.Encoding]::UTF8) }

function Get-Frontmatter ([string]$text) {
    $lines = $text -split "`r?`n"
    if ($lines.Count -lt 3 -or $lines[0].Trim() -ne '---') { return $null }
    $end = -1
    for ($i = 1; $i -lt [Math]::Min($lines.Count, 80); $i++) {
        if ($lines[$i].Trim() -eq '---') { $end = $i; break }
    }
    if ($end -lt 0) { return 'UNCLOSED' }
    $fm = @{}
    for ($i = 1; $i -lt $end; $i++) {
        $l = $lines[$i]
        if ($l -match '^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$') {
            $k = $Matches[1]; $v = $Matches[2].Trim()
            if ($v -eq '') {
                $buf = New-Object System.Collections.Generic.List[string]
                $j = $i + 1
                while ($j -lt $end -and $lines[$j] -match '^\s+-\s*(.*)$') {
                    [void]$buf.Add($Matches[1].Trim()); $j++
                }
                $i = $j - 1
                # 块状列表包回方括号，让下游的 inline 数组判断（^\[.*\]$）不再误报；
                # aliases 的 Trim('[',']') 对此仍然兼容。
                if ($buf.Count -gt 0) { $v = '[' + ($buf -join ', ') + ']' }
            }
            $fm[$k] = $v
        }
    }
    return $fm
}

$knownNames = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
$bodies = @{}
$fms    = @{}
foreach ($n in $allNotes) {
    [void]$knownNames.Add([System.IO.Path]::GetFileNameWithoutExtension($n.Name))
    $t = & $read $n.FullName
    $bodies[$n.FullName] = $t
    $fms[$n.FullName] = Get-Frontmatter $t
}
foreach ($kv in $fms.GetEnumerator()) {
    $fm = $kv.Value
    if ($fm -is [hashtable] -and $fm.ContainsKey('aliases') -and $fm['aliases']) {
        $raw = ([string]$fm['aliases']).Trim()
        $raw = $raw.Trim('[', ']')
        foreach ($a in ($raw -split ',')) {
            $a = $a.Trim().Trim('"', "'")
            if ($a) { [void]$knownNames.Add($a) }
        }
    }
}

# 名字/别名 → 文件路径，供 up / supersedes / 索引回链检查定位目标笔记
$nameToFile = New-Object 'System.Collections.Generic.Dictionary[string,string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($n in $allNotes) {
    $base = [System.IO.Path]::GetFileNameWithoutExtension($n.Name)
    if (-not $nameToFile.ContainsKey($base)) { $nameToFile[$base] = $n.FullName }
    $fm = $fms[$n.FullName]
    if ($fm -is [hashtable] -and $fm.ContainsKey('aliases') -and $fm['aliases']) {
        $raw = ([string]$fm['aliases']).Trim('[', ']')
        foreach ($a in ($raw -split ',')) {
            $a = $a.Trim().Trim('"', "'")
            if ($a -and -not $nameToFile.ContainsKey($a)) { $nameToFile[$a] = $n.FullName }
        }
    }
}
# 从 frontmatter 的 "[[目标]]" 里取目标短名（去引号 / 别名 / 标题锚点）
function Get-LinkTarget ([string]$v) {
    $m = [regex]::Match($v, '\[\[([^\]]+)\]\]')
    if (-not $m.Success) { return '' }
    $t = $m.Groups[1].Value.Split('|')[0].Split('#')[0].Trim()
    return ($t -split '/')[-1]
}

# 去掉围栏代码块与行内代码，避免把示例文本当真实语法来报
function Get-ScanText ([string]$text) {
    $t = [regex]::Replace($text, '(?s)```.*?```', '')
    return [regex]::Replace($t, '`[^`]*`', '')
}

$linkRe  = [regex]'\[\[([^\]\|#]+)'
$badLink = [regex]'\[\[[^\]]*\\\|[^\]]*\]\]'

# ---------- 逐篇 ----------
foreach ($n in $notes) {
    $relPath = & $relOf $n.FullName
    $text  = $bodies[$n.FullName]
    $lines = $text -split "`r?`n"
    $scanLines = (Get-ScanText $text) -split "`r?`n"

    # 1) BOM
    $bytes = [System.IO.File]::ReadAllBytes($n.FullName)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        Add-Err "$relPath : 带 UTF-8 BOM（frontmatter 会探测失败）→ 重存为无 BOM"
    }

    # 2) U+FFFD
    if ($text.IndexOf([char]0xFFFD) -ge 0) {
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i].IndexOf([char]0xFFFD) -ge 0) {
                Add-Err "$relPath`:$($i+1) : 含 U+FFFD 替换字符（编码损坏）→ 重写该行"; break
            }
        }
    }

    # 3) frontmatter
    #    分类说明.md 是根目录白名单文件（索引类），规范未要求它带 frontmatter，跳过检查。
    $fm = $fms[$n.FullName]
    $isClassificationDoc = ($relPath -eq '分类说明.md')
    if ($isClassificationDoc) {
        # 索引类根文件不参与 frontmatter 检查
    }
    elseif ($fm -eq 'UNCLOSED') {
        Add-Err "$relPath : frontmatter 有起始 --- 但没有闭合 ---"
    }
    elseif ($null -eq $fm) {
        Add-Soft "$relPath : 缺 frontmatter（title / created / tags）"
    }
    else {
        foreach ($k in 'title', 'created', 'tags') {
            if (-not $fm.ContainsKey($k) -or [string]::IsNullOrWhiteSpace([string]$fm[$k])) {
                Add-Soft "$relPath : frontmatter 缺 $k"
            }
        }
        if ($fm.ContainsKey('created') -and $fm['created'] -and ([string]$fm['created']) -notmatch '^\d{4}-\d{2}-\d{2}$') {
            Add-Soft "$relPath : created 应为 YYYY-MM-DD（不加引号），实为 '$($fm['created'])'"
        }
        if ($fm.ContainsKey('tags')) {
            $t = ([string]$fm['tags']).Trim()
            if ($t -eq '' -or $t -match '^\[\s*\]$') { Add-Soft "$relPath : tags 为空" }
            elseif ($t -notmatch '^\[.*\]$') { Add-Soft "$relPath : tags 应为 inline 数组 [a, b]（块状列表只在超过 5 个时用），实为 '$t'" }
        }
    }

    # 4) `[[X\|Y]]` —— 死链写法（硬错误）
    #    修完必须把这些匹配串从扫描文本里剔掉，否则下面的 wikilink 解析会把
    #    `[[X\]]` 当成一条正常链接再报一次「找不到」，同一处死链重复计数。
    $cleanLines = New-Object string[] $scanLines.Count
    for ($i = 0; $i -lt $scanLines.Count; $i++) {
        $line = $scanLines[$i]
        $ms = $badLink.Matches($line)
        if ($ms.Count -gt 0) {
            foreach ($m in $ms) {
                Add-Err "$relPath`:$($i+1) : 死链写法 $($m.Value)（表格转义残留）→ 改 [[X|Y]]"
            }
            $line = $badLink.Replace($line, '')
        }
        $cleanLines[$i] = $line
    }

    # 5) wikilink 可解析性
    for ($i = 0; $i -lt $cleanLines.Count; $i++) {
        foreach ($m in $linkRe.Matches($cleanLines[$i])) {
            $tgt = $m.Groups[1].Value.Trim()
            if ($tgt -eq '') { continue }
            $base = if ($tgt -match '\.md$') { $tgt.Substring(0, $tgt.Length - 3) } else { $tgt }
            $base = ($base -split '/')[-1]
            if (-not $knownNames.Contains($base)) {
                Add-Soft "$relPath`:$($i+1) : 链接 [[$tgt]] 在库内找不到同名笔记或别名"
            }
        }
    }

    # 6) up / supersedes / superseded-by 成对性（软警告）
    $myName = [System.IO.Path]::GetFileNameWithoutExtension($n.Name)
    if ($fm -is [hashtable]) {
        # 子笔记 up: "[[总览]]" → 总览页正文应列出本笔记（回链）
        if ($fm.ContainsKey('up') -and $fm['up']) {
            $parent = Get-LinkTarget ([string]$fm['up'])
            if ($parent -and $parent -ne $myName -and $nameToFile.ContainsKey($parent)) {
                $parentFile = $nameToFile[$parent]
                $parentBody = Get-ScanText $bodies[$parentFile]
                if ($parentBody -notmatch [regex]::Escape('[[' + $myName)) {
                    Add-Soft "$relPath : up 指向 [[$parent]]，但总览页正文未列出 [[$myName]]（应双向：子指父、父列子）"
                }
            }
        }
        # supersedes: "[[旧]]" → 旧笔记须有 superseded-by 回指本笔记
        if ($fm.ContainsKey('supersedes') -and $fm['supersedes']) {
            $old = Get-LinkTarget ([string]$fm['supersedes'])
            if ($old -and $nameToFile.ContainsKey($old)) {
                $oldFm = $fms[$nameToFile[$old]]
                $back = if ($oldFm -is [hashtable] -and $oldFm.ContainsKey('superseded-by')) { Get-LinkTarget ([string]$oldFm['superseded-by']) } else { '' }
                if ($back -ne $myName) {
                    Add-Soft "$relPath : supersedes [[$old]]，但旧笔记未写 superseded-by: [[$myName]]（须成对互指）"
                }
            }
        }
        # superseded-by: "[[新]]" → 新笔记须有 supersedes 回指本笔记
        if ($fm.ContainsKey('superseded-by') -and $fm['superseded-by']) {
            $newer = Get-LinkTarget ([string]$fm['superseded-by'])
            if ($newer -and $nameToFile.ContainsKey($newer)) {
                $newFm = $fms[$nameToFile[$newer]]
                $back = if ($newFm -is [hashtable] -and $newFm.ContainsKey('supersedes')) { Get-LinkTarget ([string]$newFm['supersedes']) } else { '' }
                if ($back -ne $myName) {
                    Add-Soft "$relPath : superseded-by [[$newer]]，但新笔记未写 supersedes: [[$myName]]（须成对互指）"
                }
            }
        }
    }
}

# ---------- 全库级检查 ----------
if (-not $Note) {
    # 7) 根目录只允许：目录、.gitignore、.gitattributes、分类说明.md
    $allowedRoot = @('.gitignore', '.gitattributes', '分类说明.md')
    foreach ($f in (Get-ChildItem -LiteralPath $root -File -Force)) {
        if ($allowedRoot -notcontains $f.Name) {
            Add-Err "根目录出现零散文件 $($f.Name)（只允许 .gitignore、.gitattributes 与 分类说明.md）→ 按归档速查归位"
        }
    }

    # 8) 同名笔记（wikilink 短名会歧义）
    $dup = $allNotes | Where-Object { $_.Name -notmatch '^\.' } |
        Group-Object { [System.IO.Path]::GetFileNameWithoutExtension($_.Name) } |
        Where-Object { $_.Count -gt 1 }
    foreach ($g in $dup) {
        $paths = ($g.Group | ForEach-Object { " " + (& $relOf $_.FullName) + ";" }) -join ''
        Add-Err "笔记名重复 '$($g.Name)'：$paths （[[短名]] 只能跳到其中一个）"
    }

    # 9) 索引页登记项：目标须存在且回链到索引（软警告）
    #   只检查形如 "- [[笔记]] —— 说明" 的真实登记行，不检查页内其它 wikilink（避免姊妹索引等误报）
    $indexNotes = $allNotes | Where-Object { [System.IO.Path]::GetFileNameWithoutExtension($_.Name) -like '*索引' }
    foreach ($idx in $indexNotes) {
        $idxName = [System.IO.Path]::GetFileNameWithoutExtension($idx.Name)
        $idxRel  = & $relOf $idx.FullName
        $idxLines = (Get-ScanText $bodies[$idx.FullName]) -split "`r?`n"
        for ($i = 0; $i -lt $idxLines.Count; $i++) {
            $m = [regex]::Match($idxLines[$i], '^\s*-\s+\[\[([^\]\|#]+)\]\]\s+——')
            if (-not $m.Success) { continue }
            $tgt = $m.Groups[1].Value.Trim()
            if (-not $nameToFile.ContainsKey($tgt)) {
                Add-Soft "$idxRel`:$($i+1) : 索引登记 [[$tgt]] 在库内找不到该笔记"
                continue
            }
            $tgtFile = $nameToFile[$tgt]
            $tgtBody = Get-ScanText $bodies[$tgtFile]
            if ($tgtBody -notmatch [regex]::Escape('[[' + $idxName)) {
                Add-Soft "$idxRel`:$($i+1) : 索引登记 [[$tgt]]，但该笔记未回链 [[$idxName]]（双向回链缺失）"
            }
        }
    }
}

# 10) 分类说明.md：登记表里脱表格的孤行（库级问题，单篇模式不拦交付）
$ct = Join-Path $root '分类说明.md'
if ((-not $Note) -and (Test-Path -LiteralPath $ct)) {
    $ctLines = (Get-ScanText (& $read $ct)) -split "`r?`n"
    $tableLine = [regex]'^\|.*\|[ \t]*$'
    $sepLine   = [regex]'^\|[\s\-:|]+\|[ \t]*$'
    $inFence = $false
    for ($i = 0; $i -lt $ctLines.Count; $i++) {
        $cur = $ctLines[$i]
        if ($cur -match '^\s*(```|~~~)') { $inFence = -not $inFence; continue }
        if ($inFence) { continue }
        if ($sepLine.IsMatch($cur)) { continue }
        if (-not $tableLine.IsMatch($cur)) { continue }
        # 只看紧邻的上一行：空行就是表格的终止边界，不能跨空行续接，
        # 否则表格后隔一个空行的孤行会被误判成表格延续而漏报。
        $prev = $i - 1
        if ($prev -ge 0 -and ($tableLine.IsMatch($ctLines[$prev]) -or $sepLine.IsMatch($ctLines[$prev]))) { continue }
        $nextIsSep = ($i + 1 -lt $ctLines.Count) -and $sepLine.IsMatch($ctLines[$i + 1])
        if ($nextIsSep) { continue }   # 表格表头，合法
        Add-Err "分类说明.md:$($i+1) : 表格行脱离表格（上一行不是表格）→ 插回「分类登记表」表格体内"
    }
}

# ---------- 结论 ----------
$e = $errors.Count
$w = $warns.Count
if ($e -gt 0) {
    Write-Host ""
    foreach ($m in $errors) { Write-Host "ERROR  $m" -ForegroundColor Red }
}
if ($w -gt 0 -and -not $Quiet) {
    Write-Host ""
    foreach ($m in $warns) { Write-Host "WARN   $m" -ForegroundColor Yellow }
}
Write-Host ""
if ($e -eq 0) {
    $tail = if ($w -gt 0) { '（警告不入退出码；要拦就加 -Strict）' } else { '' }
    Write-Host "PASS   $($notes.Count) 篇 · 0 错误 · $w 警告$tail" -ForegroundColor Green
    exit 0
}
Write-Host "FAIL   $($notes.Count) 篇 · $e 错误 · $w 警告" -ForegroundColor Red
exit $e
