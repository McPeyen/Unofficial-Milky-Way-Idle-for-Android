# Signs the release build with the app's own key, and makes that key the first time.
#   .\gradlew.bat :app:assembleRelease
#   powershell -ExecutionPolicy Bypass -File tools\sign-release.ps1
# It asks for the password of the key and stores it nowhere. Lose the key file or the password, and nobody can update the app any more.
param([string]$Key = "$env:USERPROFILE\.android\milkywayidle-release.jks")
$ErrorActionPreference = 'Stop'
$java = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:\Program Files\Android\Android Studio\jbr' }
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$tool = Get-ChildItem "$sdk\build-tools" -Directory | Sort-Object { [version]($_.Name -replace '-.*') } | Select-Object -Last 1
$signer = Join-Path $tool.FullName 'lib\apksigner.jar'
$out = Join-Path $PSScriptRoot '..\app\build\outputs\apk\release'
$plain = Join-Path $out 'app-release-unsigned.apk'; $signed = Join-Path $out 'app-release.apk'
if (-not (Test-Path $plain)) { throw 'Build the app first: .\gradlew.bat :app:assembleRelease' }

function Read-Password([string]$Ask) {
    $typed = Read-Host $Ask -AsSecureString
    (New-Object System.Net.NetworkCredential('', $typed)).Password
}

$given = [bool]$env:SIGN_PASSWORD
try {
    if (-not (Test-Path $Key)) {
        Write-Host "`nThere is no key yet, so this makes one. Choose a password and save it in your password manager.`n"
        while (-not $given) {
            $env:SIGN_PASSWORD = Read-Password 'New password, at least 6 characters'
            if ($env:SIGN_PASSWORD.Length -lt 6) { Write-Host 'That is too short.'; continue }
            if ((Read-Password 'The same password again') -ceq $env:SIGN_PASSWORD) { break }
            Write-Host 'Those two were not the same. Try again.'
        }
        & "$java\bin\keytool.exe" -genkeypair -keystore $Key -storetype PKCS12 -alias release -keyalg RSA -keysize 4096 -validity 18250 -dname 'CN=McPeyen' -storepass:env SIGN_PASSWORD
        if ($LASTEXITCODE) { throw 'The key could not be made.' }
    } elseif (-not $given) { $env:SIGN_PASSWORD = Read-Password 'Password of the key' }

    if (Test-Path $signed) { Remove-Item $signed }
    & "$java\bin\java.exe" --enable-native-access=ALL-UNNAMED -jar $signer sign --ks $Key --ks-key-alias release --ks-pass env:SIGN_PASSWORD --out $signed $plain
    if ($LASTEXITCODE) { throw 'Not signed. Was the password right?' }
    & "$java\bin\java.exe" --enable-native-access=ALL-UNNAMED -jar $signer verify --print-certs $signed
    if ($LASTEXITCODE) { throw 'The signature is not valid.' }
    Write-Host "`nSigned: $((Resolve-Path $signed).Path)`nKeep a copy of $Key somewhere safe, and its password in your password manager."
} finally { if (-not $given) { $env:SIGN_PASSWORD = $null } }
