# 打包「免安裝工具包」：從各官方站台下載編譯器／解釋器，整理成固定結構的 zip，附上 sha256 清單。
# 在 GitHub Actions（windows-latest）上執行；產物放在 dist\。
# 每個工具打包完都會用「跟應用程式相同的方式」編譯／執行一支 hello world 做冒煙測試，失敗的不會進清單。
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Root = Join-Path $env:RUNNER_TEMP 'tc'
$Dl = Join-Path $Root 'dl'
$Build = Join-Path $Root 'build'
$Dist = Join-Path (Get-Location) 'dist'
Remove-Item $Root -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $Dl, $Build, $Dist | Out-Null

$Manifest = New-Object System.Collections.ArrayList
$Failed = New-Object System.Collections.ArrayList

function Get-File([string]$Url, [string]$Name) {
  $p = Join-Path $Dl $Name
  Write-Host "下載 $Url"
  Invoke-WebRequest -Uri $Url -OutFile $p -MaximumRetryCount 4 -RetryIntervalSec 5 -UserAgent 'Flowriter-toolchains'
  return $p
}

function Test-Sha([string]$Path, [string]$Want) {
  if (-not $Want) { throw "沒有校驗碼可以比對：$Path" }
  $got = (Get-FileHash $Path -Algorithm SHA256).Hash.ToLower()
  if ($got -ne $Want.ToLower()) { throw "sha256 不符：$Path（$got ≠ $Want）" }
}

# 解壓 zip／7z 到暫存資料夾；若只有單一頂層資料夾就把它「拆掉」，內容放進 $Dest
function Expand-Flat([string]$Archive, [string]$Dest) {
  $tmp = Join-Path $Dl ([guid]::NewGuid().ToString('n'))
  New-Item -ItemType Directory -Force $tmp | Out-Null
  & 7z x $Archive "-o$tmp" -y | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "解壓失敗：$Archive" }
  $items = @(Get-ChildItem $tmp -Force)
  $src = if ($items.Count -eq 1 -and $items[0].PSIsContainer) { $items[0].FullName } else { $tmp }
  New-Item -ItemType Directory -Force $Dest | Out-Null
  Get-ChildItem $src -Force | Move-Item -Destination $Dest -Force
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

function Add-Tool([string]$Id, [string]$Version) {
  $dir = Join-Path $Build $Id
  @{ id = $Id; version = $Version } | ConvertTo-Json -Compress | Set-Content (Join-Path $dir 'installed.json') -Encoding utf8
  $zip = Join-Path $Dist "$Id-win-x64.zip"
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
  Push-Location $dir
  & 7z a -tzip -mx=5 $zip '.\*' | Out-Null
  Pop-Location
  if ($LASTEXITCODE -ne 0) { throw "打包失敗：$Id" }
  $f = Get-Item $zip
  [void]$Manifest.Add([ordered]@{ id = $Id; version = $Version; file = $f.Name; sha256 = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower(); size = $f.Length })
  Write-Host "完成 $Id $Version（$([math]::Round($f.Length / 1MB)) MB）"
}

# 冒煙測試：在乾淨資料夾裡寫一支 hello，用跟應用程式一樣的指令跑，輸出必須含 "hello-fw"
function Test-Run([string]$Label, [scriptblock]$Body) {
  $w = Join-Path $Root ("t-" + [guid]::NewGuid().ToString('n'))
  New-Item -ItemType Directory -Force $w | Out-Null
  Push-Location $w
  try {
    $out = (& $Body 2>&1 | Out-String)
    if ($out -notmatch 'hello-fw') { throw "冒煙測試沒有看到預期輸出：$Label`n$out" }
    Write-Host "冒煙測試通過：$Label"
  } finally { Pop-Location }
}

function Build-Tool([string]$Id, [scriptblock]$Body) {
  try { & $Body }
  catch {
    Write-Warning "[$Id] 失敗，不放進清單：$($_.Exception.Message)"
    [void]$Failed.Add($Id)
    Remove-Item (Join-Path $Build $Id) -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $Dist "$Id-win-x64.zip") -Force -ErrorAction SilentlyContinue
  }
}

$Zig = Join-Path $Build 'zig\zig.exe'

# ---------- Zig（C／C++） ----------
Build-Tool 'zig' {
  $idx = Invoke-RestMethod 'https://ziglang.org/download/index.json'
  $ver = ($idx.PSObject.Properties.Name | Where-Object { $_ -match '^\d+\.\d+\.\d+$' } | Sort-Object { [version]$_ } | Select-Object -Last 1)
  $e = $idx.$ver.'x86_64-windows'
  $f = Get-File $e.tarball 'zig.zip'
  Test-Sha $f $e.shasum
  Expand-Flat $f (Join-Path $Build 'zig')
  Add-Tool 'zig' $ver
  Test-Run 'C' { Set-Content main.c '#include <stdio.h>
int main(){puts("hello-fw");return 0;}'; & $Zig cc main.c -o prog.exe -lm; if ($LASTEXITCODE) { throw 'zig cc 失敗' }; & .\prog.exe }
  Test-Run 'C++' { Set-Content main.cpp '#include <iostream>
int main(){std::cout<<"hello-fw\n";}'; & $Zig 'c++' main.cpp -o prog.exe -std=c++17; if ($LASTEXITCODE) { throw 'zig c++ 失敗' }; & .\prog.exe }
}

# ---------- Go ----------
Build-Tool 'go' {
  $rels = Invoke-RestMethod 'https://go.dev/dl/?mode=json'
  $rel = $rels | Where-Object { $_.stable } | Select-Object -First 1
  $file = $rel.files | Where-Object { $_.os -eq 'windows' -and $_.arch -eq 'amd64' -and $_.kind -eq 'archive' -and $_.filename -like '*.zip' } | Select-Object -First 1
  $f = Get-File "https://go.dev/dl/$($file.filename)" 'go.zip'
  Test-Sha $f $file.sha256
  Expand-Flat $f (Join-Path $Build 'go')
  Add-Tool 'go' $rel.version
  $go = Join-Path $Build 'go\bin\go.exe'
  Test-Run 'Go' { Set-Content main.go 'package main
import "fmt"
func main(){ fmt.Println("hello-fw") }'; $env:GOTOOLCHAIN = 'local'; & $go run main.go }
}

# ---------- Java（JDK 21，去掉 jmods 與原始碼壓縮檔以縮小體積） ----------
Build-Tool 'java' {
  $a = (Invoke-RestMethod 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse')[0]
  $p = $a.binary.package
  $f = Get-File $p.link 'java.zip'
  Test-Sha $f $p.checksum
  Expand-Flat $f (Join-Path $Build 'java')
  Remove-Item (Join-Path $Build 'java\jmods') -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $Build 'java\lib\src.zip') -Force -ErrorAction SilentlyContinue
  Add-Tool 'java' $a.release_name
  $java = Join-Path $Build 'java\bin\java.exe'
  Test-Run 'Java' { Set-Content Main.java 'public class Main { public static void main(String[] a){ System.out.println("hello-fw"); } }'; & $java Main.java }
}

# ---------- PHP ----------
Build-Tool 'php' {
  $rels = Invoke-RestMethod 'https://windows.php.net/downloads/releases/releases.json'
  $best = $null
  foreach ($prop in $rels.PSObject.Properties) {
    $r = $prop.Value
    if (-not $r.version) { continue }
    foreach ($b in $r.PSObject.Properties) {
      if ($b.Name -match '^nts-.*-x64$' -and $b.Value.zip) {
        if (-not $best -or [version]($r.version -replace '[^\d.].*$', '') -gt $best.v) { $best = @{ v = [version]($r.version -replace '[^\d.].*$', ''); ver = $r.version; zip = $b.Value.zip } }
      }
    }
  }
  if (-not $best) { throw '找不到 PHP 的 Windows nts x64 版' }
  $f = Get-File "https://windows.php.net/downloads/releases/$($best.zip.path)" 'php.zip'
  Test-Sha $f $best.zip.sha256
  Expand-Flat $f (Join-Path $Build 'php')
  Add-Tool 'php' $best.ver
  $php = Join-Path $Build 'php\php.exe'
  Test-Run 'PHP' { Set-Content main.php '<?php echo "hello-fw\n";'; & $php main.php }
}

# ---------- Lua（用 Zig 從官方原始碼編譯） ----------
Build-Tool 'lua' {
  if (-not (Test-Path $Zig)) { throw '需要先有 Zig' }
  $ver = '5.4.7'
  $f = Get-File "https://www.lua.org/ftp/lua-$ver.tar.gz" 'lua.tgz'
  $src = Join-Path $Dl 'luasrc'
  New-Item -ItemType Directory -Force $src | Out-Null
  & tar -xzf $f -C $src
  $files = Get-ChildItem (Join-Path $src "lua-$ver\src\*.c") | Where-Object { $_.Name -ne 'luac.c' } | ForEach-Object { $_.FullName }
  $dir = Join-Path $Build 'lua'
  New-Item -ItemType Directory -Force $dir | Out-Null
  & $Zig cc -O2 -o (Join-Path $dir 'lua.exe') @files
  if ($LASTEXITCODE) { throw '編譯 Lua 失敗' }
  Add-Tool 'lua' $ver
  $lua = Join-Path $dir 'lua.exe'
  Test-Run 'Lua' { Set-Content main.lua 'print("hello-fw")'; & $lua main.lua }
}

# ---------- Ruby（RubyInstaller2，7z → zip） ----------
Build-Tool 'ruby' {
  $h = @{ 'User-Agent' = 'Flowriter-toolchains' }
  if ($env:GITHUB_TOKEN) { $h['Authorization'] = "Bearer $env:GITHUB_TOKEN" }
  $rel = Invoke-RestMethod 'https://api.github.com/repos/oneclick/rubyinstaller2/releases/latest' -Headers $h
  $asset = $rel.assets | Where-Object { $_.name -match '^rubyinstaller-\d+\.\d+\.\d+-\d+-x64\.7z$' } | Select-Object -First 1
  if (-not $asset) { throw '找不到 RubyInstaller 的 x64 7z' }
  $f = Get-File $asset.browser_download_url 'ruby.7z'
  if ($asset.digest -match '^sha256:(.+)$') { Test-Sha $f $Matches[1] }
  Expand-Flat $f (Join-Path $Build 'ruby')
  Add-Tool 'ruby' ($rel.tag_name -replace '^RubyInstaller-', '')
  $ruby = Join-Path $Build 'ruby\bin\ruby.exe'
  Test-Run 'Ruby' { Set-Content main.rb 'puts "hello-fw"'; & $ruby main.rb }
}

# ---------- Perl（Strawberry Perl 便攜版，去掉 C 編譯器的標頭與函式庫） ----------
Build-Tool 'perl' {
  $rels = Invoke-RestMethod 'https://strawberryperl.com/releases.json'
  $hit = $rels | Where-Object { $_.archname -match '64' -and $_.edition.portable.url } | Select-Object -First 1
  if (-not $hit) { throw '找不到 Strawberry Perl 的便攜版' }
  $f = Get-File $hit.edition.portable.url 'perl.zip'
  if ($hit.edition.portable.sha256) { Test-Sha $f $hit.edition.portable.sha256 }
  New-Item -ItemType Directory -Force (Join-Path $Build 'perl') | Out-Null
  & 7z x $f "-o$(Join-Path $Build 'perl')" -y | Out-Null
  foreach ($d in 'include', 'lib', 'libexec', 'share', 'x86_64-w64-mingw32') { Remove-Item (Join-Path $Build "perl\c\$d") -Recurse -Force -ErrorAction SilentlyContinue }
  Add-Tool 'perl' $hit.version
  $perl = Join-Path $Build 'perl\perl\bin\perl.exe'
  Test-Run 'Perl' { Set-Content main.pl 'print "hello-fw\n";'; & $perl main.pl }
}

# ---------- Rust（windows-gnu 工具鏈＋用 Zig 當連結器的小包裝程式） ----------
Build-Tool 'rust' {
  if (-not (Test-Path $Zig)) { throw '需要先有 Zig' }
  $env:RUSTUP_HOME = Join-Path $Root 'rustup'
  $env:CARGO_HOME = Join-Path $Root 'cargo'
  $init = Get-File 'https://win.rustup.rs/x86_64' 'rustup-init.exe'
  & $init -y --no-modify-path --profile minimal --default-host x86_64-pc-windows-gnu --default-toolchain stable
  if ($LASTEXITCODE) { throw 'rustup 安裝失敗' }
  $tcDir = Get-ChildItem (Join-Path $env:RUSTUP_HOME 'toolchains') | Select-Object -First 1
  $dir = Join-Path $Build 'rust'
  Copy-Item $tcDir.FullName $dir -Recurse
  $rustc = Join-Path $dir 'bin\rustc.exe'
  $ver = ((& $rustc --version) -split ' ')[1]
  # 連結器包裝：rustc 呼叫它，它轉給 `zig cc -target x86_64-windows-gnu`，並濾掉 zig 沒有的 -lgcc_eh／-lgcc_s／-lgcc
  $c = Join-Path $Root 'zigcc.c'
  Set-Content $c @'
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
static void addq(char *buf, size_t *n, const char *a) {
  buf[(*n)++] = ' '; buf[(*n)++] = '"';
  for (const char *p = a; *p; p++) {
    size_t bs = 0; while (*p == '\\') { bs++; p++; }
    if (!*p) { for (size_t i = 0; i < bs * 2; i++) buf[(*n)++] = '\\'; break; }
    if (*p == '"') { for (size_t i = 0; i < bs * 2 + 1; i++) buf[(*n)++] = '\\'; buf[(*n)++] = '"'; }
    else { for (size_t i = 0; i < bs; i++) buf[(*n)++] = '\\'; buf[(*n)++] = *p; }
  }
  buf[(*n)++] = '"';
}
int main(int argc, char **argv) {
  char self[MAX_PATH]; GetModuleFileNameA(NULL, self, MAX_PATH);
  char *s = strrchr(self, '\\'); if (s) *s = 0;
  size_t cap = 1 << 20; char *cmd = malloc(cap); size_t n = 0;
  n += snprintf(cmd, cap, "\"%s\\..\\zig\\zig.exe\" cc -target x86_64-windows-gnu", self);
  for (int i = 1; i < argc; i++) {
    const char *a = argv[i];
    /* zig 自己提供 C 執行環境與 libgcc 的功能，這些函式庫它找不到，直接略過 */
    if (!strcmp(a, "-lgcc_s") || !strcmp(a, "-lgcc") || !strcmp(a, "-lmsvcrt") || !strcmp(a, "-lpthread") || !strcmp(a, "-l:libpthread.a")) continue;
    if (!strcmp(a, "-lsynchronization")) a = "-lapi-ms-win-core-synch-l1-2-0";
    if (!strcmp(a, "-lgcc_eh")) a = "-lunwind"; /* 例外處理的 _Unwind_* 由 zig 內建的 libunwind 提供 */
    if (n + 4 * strlen(a) + 8 >= cap) return 99;
    addq(cmd, &n, a);
  }
  cmd[n] = 0;
  STARTUPINFOA si = { sizeof si }; PROCESS_INFORMATION pi;
  if (!CreateProcessA(NULL, cmd, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi)) return 98;
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 1; GetExitCodeProcess(pi.hProcess, &code);
  return (int)code;
}
'@
  & $Zig cc -O2 -o (Join-Path $dir 'zigcc.exe') $c
  if ($LASTEXITCODE) { throw '編譯連結器包裝失敗' }
  $linker = Join-Path $dir 'zigcc.exe'
  # 冒煙測試要在打包「之前」就先過一次（失敗就不用壓縮了）
  # 診斷：試幾組參數，把每組的輸出都印出來（失敗時看得到真正的連結錯誤）
  $variants = @(
    @('no-self-contained', @('-C', "linker=$linker", '-C', 'link-self-contained=no')),
    @('linker-only', @('-C', "linker=$linker")),
    @('crt-static', @('-C', "linker=$linker", '-C', 'link-self-contained=no', '-C', 'target-feature=+crt-static'))
  )
  $ok = $null
  foreach ($v in $variants) {
    $w = Join-Path $Root ('rt-' + $v[0]); New-Item -ItemType Directory -Force $w | Out-Null
    Push-Location $w
    Set-Content main.rs 'fn main(){ println!("hello-fw"); }'
    $o = (& $rustc main.rs -o prog.exe @($v[1]) 2>&1 | Out-String)
    $code = $LASTEXITCODE
    Write-Host "=== rust 連結參數 [$($v[0])] 結束碼 $code ==="
    Write-Host $o
    if ($code -eq 0 -and ((& .\prog.exe 2>&1 | Out-String) -match 'hello-fw')) { $ok = $v; Pop-Location; break }
    Pop-Location
  }
  if (-not $ok) { throw 'rustc 所有連結參數都失敗，見上面的輸出' }
  # 參數檔：每行一個參數；連結器路徑換成 {LINKER}，應用程式執行時再換回實際位置
  Set-Content (Join-Path $dir 'linker-args.txt') (($ok[1] | ForEach-Object { $_.Replace($linker, '{LINKER}') }) -join "`n")
  Add-Tool 'rust' $ver
}

# ---------- 清單與整合包 ----------
if ($Manifest.Count -eq 0) { throw '一個工具都沒打包成功' }
@{ version = 1; generated = (Get-Date).ToUniversalTime().ToString('o'); tools = $Manifest } | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $Dist 'toolchains.json') -Encoding utf8

# 整合包：把成功的工具資料夾放在一起，解壓到「工具資料夾」就能用（手動安裝用）
$all = Join-Path $Dist 'flowriter-toolchains-win-x64.zip'
Remove-Item $all -Force -ErrorAction SilentlyContinue
Push-Location $Build
& 7z a -tzip -mx=3 $all '.\*' | Out-Null
Pop-Location

Write-Host "成功：$(($Manifest | ForEach-Object { $_.id }) -join ', ')"
if ($Failed.Count) { Write-Warning "失敗（未放進清單）：$($Failed -join ', ')" }
Get-ChildItem $Dist | Select-Object Name, @{ n = 'MB'; e = { [math]::Round($_.Length / 1MB) } } | Format-Table | Out-String | Write-Host
