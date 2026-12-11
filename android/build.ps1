$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$sdk = $env:ANDROID_HOME
if (!$sdk) { $sdk = $env:ANDROID_SDK_ROOT }
if (!$sdk -or !$env:JAVA_HOME) { throw 'Set ANDROID_HOME and JAVA_HOME before building.' }
$tools = Join-Path $sdk 'build-tools/36.0.0'
$platform = Join-Path $sdk 'platforms/android-36/android.jar'
$jdk = Join-Path $env:JAVA_HOME 'bin'
$env:PATH = "$jdk;$env:PATH"
$out = Join-Path $root 'target/android'
$stage = Join-Path $out ([guid]::NewGuid().ToString())
function Run($program, $arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "$program exited with $LASTEXITCODE" }
}
Push-Location $root
try {
    Run 'npm.cmd' @('run', 'build:ui', '--', '--outDir', "$stage/assets")
    New-Item -ItemType Directory -Force "$stage/res/drawable", "$stage/classes", "$stage/dex" | Out-Null
    Copy-Item 'icons/11_Cutout_Ribbon_M_Violet.png' "$stage/res/drawable/app_icon.png"
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
    $parts = $version.Split('.')
    $versionCode = [int]$parts[0] * 1000000 + [int]$parts[1] * 1000 + [int]$parts[2]
    Run "$tools/aapt2.exe" @('compile', '--dir', "$stage/res", '-o', "$stage/resources.zip")
    Run "$tools/aapt2.exe" @('link', '-I', $platform, '--manifest', "$PSScriptRoot/AndroidManifest.xml",
        '--version-name', $version, '--version-code', $versionCode, '-o', "$stage/unsigned.apk", "$stage/resources.zip")
    Run "$jdk/jar.exe" @('ufM', "$stage/unsigned.apk", '-C', $stage, 'assets')
    Run "$jdk/javac.exe" @('--release', '8', '-encoding', 'UTF-8', '-classpath', $platform, '-d', "$stage/classes",
        "$PSScriptRoot/MainActivity.java", "$PSScriptRoot/MobileFiles.java", "$PSScriptRoot/AllhenAccount.java")
    $classes = Get-ChildItem "$stage/classes" -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName
    Run "$tools/d8.bat" (@('--lib', $platform, '--min-api', '26', '--output', "$stage/dex") + $classes)
    Push-Location "$stage/dex"
    try { Run "$tools/aapt.exe" @('add', "$stage/unsigned.apk", 'classes.dex') }
    finally { Pop-Location }
    Run "$tools/zipalign.exe" @('-f', '4', "$stage/unsigned.apk", "$stage/aligned.apk")
    $keystore = $env:MANGAREADER_ANDROID_KEYSTORE
    if (!$keystore) {
        $keystore = Join-Path $out 'debug.keystore'
        if (!(Test-Path -LiteralPath $keystore)) {
            Run "$jdk/keytool.exe" @('-genkeypair', '-keystore', $keystore, '-storepass', 'android',
                '-keypass', 'android', '-alias', 'androiddebugkey', '-dname', 'CN=MangaReader Debug', '-keyalg', 'RSA', '-validity', '10000')
        }
        $signing = @('--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--ks-key-alias', 'androiddebugkey')
    } else {
        $signing = @('--ks-pass', 'env:MANGAREADER_ANDROID_STOREPASS', '--key-pass', 'env:MANGAREADER_ANDROID_KEYPASS')
    }
    $apk = Join-Path $out 'MangaReader-Android.apk'
    Run "$tools/apksigner.bat" (@('sign', '--ks', $keystore, '--out', $apk) + $signing + @("$stage/aligned.apk"))
    Run "$tools/apksigner.bat" @('verify', $apk)
    Write-Output $apk
} finally {
    Pop-Location
    $stage = [IO.Path]::GetFullPath($stage)
    $prefix = [IO.Path]::GetFullPath($out).TrimEnd('\') + '\'
    if ($stage.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $stage)) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
