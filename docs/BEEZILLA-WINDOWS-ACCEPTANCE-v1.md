# BeeZilla native Windows x64 acceptance, v1

**Target (2026-12-10):** `f5bbac712879d8118684b5b130be516361853c32` in `LockedWater305/agent-relay`. This is a build-only review procedure, not a release or a record of a native pass. Use Windows PowerShell in a disposable native x64 Windows machine/VM. Keep separate clean-install and upgrade snapshots or accounts. No production profiles, credentials, cloud calls, releases, or changes to Windows trust settings.

## Inputs and stop conditions

- Fresh detached checkout at the target commit; native x64 Node 22 or later with `node:module.stripTypeScriptTypes`, and npm. Use approved dependency sources/caches; no purchases or new access are authorized here.
- Approved nonempty **recipe** publisher pin JSON and its SHA-256. The checked-in `publishers.json` is empty. Supply the approved file through `BZ_RECIPE_PUBLISHER_FILE`; it is not a Windows signing certificate. Never substitute dev/test pins for an acceptance artifact.
- From the finalized candidate's build/signing record: exact installer filename/bytes, approved SHA-256, and independently approved Authenticode certificate **subject and thumbprint**. Signing is separate. The checkout does not establish a signer. Missing signer, unsigned/untrusted file, or mismatch blocks signed acceptance; retain build evidence only. Do not bypass SmartScreen.
- For upgrade: a known-good, compatible predecessor installer with its own approved version, SHA-256 and signer; a disposable profile with the local session API below. Missing predecessor means **upgrade blocked**, not passed by reinstalling the candidate.
- Existing private evidence directories outside the checkout and install trees, separate for clean and upgrade. The PowerShell variables used below (`$ApprovedPinsFile`, `$ApprovedPinsSha256`, `$Installer`, `$ExpectedSetupSha256`, `$ExpectedSignerSubject`, `$ExpectedSignerThumbprint`, `$InstallDir`, `$EvidenceDir`) are operator-supplied from these inputs. Do not record keys, raw pin files, the bearer token, or raw `runtime.json` in evidence.

## 1. Build once from clean source

From the repo root, confirm the checkout, builder architecture and Node toolchain. Reject preexisting build output rather than deleting someone else's work. Record Windows build/architecture, Git SHA, Node/npm versions and command output.

```powershell
$ErrorActionPreference = 'Stop'
$tip = 'f5bbac712879d8118684b5b130be516361853c32'
if ((git rev-parse HEAD) -ne $tip -or (git status --porcelain)) { throw 'Wrong or dirty checkout' }
if ((Test-Path '.output') -or (Test-Path 'desktop\stage') -or (Test-Path 'dist-desktop')) { throw 'Use a fresh build directory' }
$cpu = @(Get-CimInstance -ClassName Win32_Processor)
if (!$cpu.Count -or @($cpu | Where-Object { $_.Architecture -ne 9 -or $_.AddressWidth -ne 64 }).Count) { throw 'Native Windows x64 required' }
if ((node -p "process.platform + ':' + process.arch") -ne 'win32:x64') { throw 'Use Windows x64 Node' }
node -e "if (+process.versions.node.split('.')[0] < 22 || typeof require('node:module').stripTypeScriptTypes !== 'function') process.exit(1)"
if ($LASTEXITCODE) { throw 'Node does not meet the fixture requirements' }
node --version
npm.cmd --version
Get-CimInstance -ClassName Win32_OperatingSystem | Select-Object Version, BuildNumber, OSArchitecture
$cpu | Select-Object Architecture, AddressWidth

$env:NODE_ENV = 'development'
npm.cmd ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Root lockfile install failed' }
npm.cmd --prefix desktop ci --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Desktop lockfile install failed' }
node --test scripts/test-honcho-privacy.mjs scripts/test-verify-installer.mjs desktop/test-runtime-import-staging.mjs
if ($LASTEXITCODE) { throw 'Offline fixture failure' }
node desktop/test-pglite-staging.mjs
if ($LASTEXITCODE) { throw 'PGlite staging fixture failure' }

$env:BZ_RECIPE_PUBLISHER_FILE = (Resolve-Path -LiteralPath $ApprovedPinsFile).Path
if ((Get-FileHash -LiteralPath $env:BZ_RECIPE_PUBLISHER_FILE -Algorithm SHA256).Hash -ne $ApprovedPinsSha256) { throw 'Unapproved pin file bytes' }
node desktop/dist.mjs all
if ($LASTEXITCODE) { throw 'Build failed' }
```

The focused suites are synthetic: 11 Honcho, 12 verifier, 5 launcher/staging (2 explicitly skip on Windows), and 6 PGlite asset checks. Record passes/skips/failures separately. `all` runs local Vite `build` plus installed electron-builder `--win nsis --publish never`; `stage` alone does **not** make an installer. **Do not run `desktop/release.mjs`.**

Keep the same run's `desktop/stage/MANIFEST.json`, `dist-desktop/win-unpacked/`, and `dist-desktop/BeeZilla-Setup-0.2.12.exe` (version from `desktop/package.json`). Use `Get-FileHash -LiteralPath 'dist-desktop/win-unpacked/resources/app/publishers.json' -Algorithm SHA256` and require the approved recipe pin digest. Record IDs/hash, not key material. Capture the finalized installer digest in the build/signing record **before transfer**; never use the just-computed test-machine hash as its own expected value.

## 2. Identify the actual installer and signer

Use the checkout/output of the same clean build for the verifier. `$Installer` is the explicit full path to the finalized candidate. Keep the verifier's unmodified log and these Windows results. Apply the same digest/signer checks to the predecessor before its installation.

```powershell
node scripts/verify-installer.mjs --acceptance --installer "$Installer" --expected-sha256 "$ExpectedSetupSha256"
if ($LASTEXITCODE) { throw 'Installer file or separate unpacked-content checks failed' }

$hash = Get-FileHash -LiteralPath $Installer -Algorithm SHA256
$hash
Get-Item -LiteralPath $Installer | Select-Object FullName, Length
if ($hash.Hash -ne $ExpectedSetupSha256) { throw 'Installer SHA-256 mismatch; do not install' }
$sig = Get-AuthenticodeSignature -LiteralPath $Installer
$sig | Select-Object Status, StatusMessage, SignatureType
$sig.SignerCertificate | Select-Object Subject, Thumbprint
if ($sig.Status -ne 'Valid' -or !$sig.SignerCertificate -or
    $sig.SignerCertificate.Subject -cne $ExpectedSignerSubject -or
    $sig.SignerCertificate.Thumbprint -ne ($ExpectedSignerThumbprint -replace '\s', '')) {
    throw 'Expected Windows signer not verified; do not install'
}
```

The Node verifier does not validate signing or tie unpacked output to installed files. Validity and identity of the **installer** signature are not claims about the signatures of individual installed files. See [Windows hash](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/get-filehash?view=powershell-5.1) and [Authenticode](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature?view=powershell-5.1).

## 3. Verify what the candidate actually installs

In the clean snapshot, run that exact installer interactively as the disposable standard user. Choose a new empty `$InstallDir`. If it launches on completion, exit via BeeZilla's menu before inventory. Run these checks again after upgrading, using distinct evidence paths for the two runs.

```powershell
$installedExe = (Resolve-Path -LiteralPath (Join-Path $InstallDir 'BeeZilla.exe')).Path
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead($installedExe))
try {
    if ($reader.BaseStream.Length -lt 64 -or $reader.ReadUInt16() -ne 0x5A4D) { throw 'No DOS header' }
    [void]$reader.BaseStream.Seek(60, [IO.SeekOrigin]::Begin)
    $pe = [long]($reader.ReadUInt32())
    if ($pe -lt 64 -or $pe -gt ($reader.BaseStream.Length - 26)) { throw 'Invalid PE offset' }
    [void]$reader.BaseStream.Seek($pe, [IO.SeekOrigin]::Begin)
    if ($reader.ReadUInt32() -ne 0x4550) { throw 'No PE header' }
    $machine = $reader.ReadUInt16()
    [void]$reader.BaseStream.Seek(($pe + 24), [IO.SeekOrigin]::Begin)
    $magic = $reader.ReadUInt16()
} finally { $reader.Dispose() }
'Installed BeeZilla.exe: machine 0x{0:X4}, optional magic 0x{1:X4}' -f $machine, $magic
if ($machine -ne 0x8664 -or $magic -ne 0x020B) { throw 'Installed app is not Windows x64 PE32+' }
Get-FileHash -LiteralPath $installedExe -Algorithm SHA256

function ResourceInventory([string]$Path) {
    $root = (Resolve-Path -LiteralPath $Path).Path.TrimEnd([char[]]'\/')
    if (!(Test-Path -LiteralPath (Join-Path $root 'app.asar') -PathType Leaf) -or
        !(Test-Path -LiteralPath (Join-Path $root 'app') -PathType Container)) { throw "Missing shell or runtime: $root" }
    Get-ChildItem -LiteralPath $root -File -Force -Recurse | ForEach-Object {
        $relative = $_.FullName.Substring($root.Length + 1).Replace('\', '/')
        $sha = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
        '{0}|{1}|{2}' -f $relative, $_.Length, $sha
    } | Sort-Object -CaseSensitive
}
$built = @(ResourceInventory 'dist-desktop\win-unpacked\resources')
$installed = @(ResourceInventory (Join-Path $InstallDir 'resources'))
$built | Set-Content -LiteralPath (Join-Path $EvidenceDir 'built-resources.txt') -Encoding UTF8
$installed | Set-Content -LiteralPath (Join-Path $EvidenceDir 'installed-resources.txt') -Encoding UTF8
$diff = @(Compare-Object -ReferenceObject $built -DifferenceObject $installed -CaseSensitive)
if ($diff.Count) { $diff; throw 'Installed resource inventory differs from the same clean build' }
```

Compare all relative paths, sizes and hashes, including `app.asar` and the entire runtime under `resources/app`. Do not compare the installer wrapper's machine field with the app's: an NSIS wrapper can be PE32 even with an x64 payload. The host and file values come from [Win32_Processor](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-processor#architecture) and the [PE format](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format).

## 4. Clean boot and upgrade preserving local state

Keep outbound traffic blocked during smoke. No `DATABASE_URL`, `BZ_DATA_DIR` override, cloud/provider keys, `BZ_SKIP_READY_PROBE`, or test hooks. Launch the installed `BeeZilla.exe` with `Start-Process -FilePath $installedExe`, not the unpacked copy, dev Electron or a direct server process. In `Get-Process -Name BeeZilla | Select-Object Id, Path`, require a running process at the exact installed path. Talk must paint, **BeeZilla > Settings…** must open (first run can open it automatically), and no login/key is required for this smoke. Do not select Connect.

Use the live handshake while the app is open. Assign the token to a local variable only; do not print it. Health and session reads must work over the literal loopback address. The session read hits the local database, not just a ready port.

```powershell
function ReadLocalRuntime {
    $data = Join-Path $env:APPDATA 'BeeZilla\data'
    $r = Get-Content -LiteralPath (Join-Path $data 'runtime.json') -Raw | ConvertFrom-Json
    $port = [int]$r.port
    if ($r.dataDir -ne $data -or $r.host -cne '127.0.0.1' -or !$r.token -or $port -lt 1 -or $port -gt 65535) { throw 'Unexpected runtime handshake' }
    [pscustomobject]@{ Base = "http://127.0.0.1:$port"; Headers = @{ Authorization = 'Bearer ' + $r.token } }
}
$local = ReadLocalRuntime
$opts = @{ UseBasicParsing = $true; TimeoutSec = 10; MaximumRedirection = 0 }
$health = Invoke-RestMethod @opts -Uri "$($local.Base)/api/agent/health"
$list = Invoke-RestMethod @opts -Uri "$($local.Base)/api/buzzy/sessions" -Headers $local.Headers
if (!$health.ok -or $null -eq $list.sessions) { throw 'Local health or database read failed' }
[pscustomobject]@{ Loopback = $local.Base; HealthOK = $true; SessionReadOK = $true }
```

After recording the clean result, quit normally and confirm the runtime stops. For **upgrade**, start in a different disposable snapshot/account. Install/launch the verified predecessor in its own known directory. Run the health/read block, then create only this dummy Talk session (no model turn):

```powershell
$title = 'Windows upgrade acceptance ' + [guid]::NewGuid().ToString('N')
$seed = Invoke-RestMethod @opts -Method Post -Uri "$($local.Base)/api/buzzy/sessions" -Headers $local.Headers -ContentType 'application/json' -Body (@{ title = $title } | ConvertTo-Json -Compress)
$id = $seed.session.id
if (!$id -or $seed.session.title -cne $title) { throw 'Predecessor did not persist the fixture' }
```

Keep the synthetic ID and title. Quit, relaunch the predecessor, reread its handshake and GET the session list to prove the row persisted; do not proceed without it. Quit gracefully and snapshot the profile. Install the **same verified candidate over the predecessor** in the same directory/account, without uninstalling or clearing `%APPDATA%\BeeZilla\data`. Recheck installed architecture/resources, launch, reread the new handshake, and repeat health and session GET. Require no reset or migration error. After each predecessor/candidate restart, rerun the health/read block and check `@($list.sessions | Where-Object { $_.id -ceq $id -and $_.title -ceq $title }).Count -eq 1` is true. Include a candidate quit/relaunch. Never copy files into a production profile or recreate the marker to force a pass.

## Evidence and disposition

Record UTC/operator, source commit and toolchain/build logs, pin digest and key IDs, candidate/predecessor digest and signer status/identity, installer and executing paths, installed PE fields, both resource inventories and any diff. Keep separate redacted clean and upgrade screenshots, loopback results, synthetic row ID/title before and after, and relevant `%APPDATA%\BeeZilla\logs\main.log` excerpts. Report **PASS / FAIL / BLOCKED** for each gate: build and fixtures, file/digest, signer, installed resources/x64, clean boot, upgrade durability. An unsigned build, missing predecessor, synthetic test, or no native Windows run leaves its respective gate unverified. No publishing follows automatically.

Repo references: [desktop build](../desktop/dist.mjs), [NSIS/layout](../desktop/package.json), [verifier](../scripts/verify-installer.mjs), [launch/data](../desktop/supervisor.mjs), [menu/Settings](../desktop/main.mjs), [runtime handshake](../scripts/beezilla-local.mjs), [local auth](../src/lib/local-owner.ts), [session routes](../src/lib/buzzy/chat.nitro.ts), [PGlite selection](../src/lib/db.ts).
