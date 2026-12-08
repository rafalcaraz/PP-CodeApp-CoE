param(
    [Parameter(Mandatory = $true)][string]$Tools,
    [Parameter(Mandatory = $true)][string]$Output,
    [Parameter(Mandatory = $true)][string]$Key,
    [switch]$Test
)
$ErrorActionPreference = 'Stop'
$packages = @{
    'Microsoft.CrmSdk.CoreAssemblies' = '9.0.2.59'
    'Microsoft.Net.Compilers.Toolset' = '4.8.0'
    'Microsoft.NETFramework.ReferenceAssemblies.net462' = '1.0.3'
}
foreach ($package in $packages.GetEnumerator()) {
    if (-not (Test-Path (Join-Path $Tools "$($package.Key).$($package.Value)"))) {
        & nuget install $package.Key -Version $package.Value -OutputDirectory $Tools -NonInteractive -Verbosity quiet
        if ($LASTEXITCODE -ne 0) { throw "Restore failed: $($package.Key)" }
    }
}
New-Item -ItemType Directory -Force $Output | Out-Null
if (-not (Test-Path $Key)) {
    New-Item -ItemType Directory -Force (Split-Path $Key) | Out-Null
    $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider(2048)
    try { [IO.File]::WriteAllBytes($Key, $rsa.ExportCspBlob($true)) }
    finally { $rsa.PersistKeyInCsp = $false; $rsa.Dispose() }
}
$sdk = Join-Path $Tools 'Microsoft.CrmSdk.CoreAssemblies.9.0.2.59\lib\net462'
$refs = Join-Path $Tools 'Microsoft.NETFramework.ReferenceAssemblies.net462.1.0.3\build\.NETFramework\v4.6.2'
$compiler = Join-Path $Tools 'Microsoft.Net.Compilers.Toolset.4.8.0\tasks\net472\csc.exe'
$references = @('mscorlib', 'System', 'System.Core', 'System.Xml', 'System.Runtime.Serialization', 'System.ServiceModel') |
    ForEach-Object { "/reference:$(Join-Path $refs "$_.dll")" }
$references += "/reference:$(Join-Path $sdk 'Microsoft.Xrm.Sdk.dll')", "/reference:$(Join-Path $sdk 'Microsoft.Crm.Sdk.Proxy.dll')"
$source = @('AssemblyInfo.cs', 'Json.cs', 'Contract.cs', 'AttestationPlugin.cs', 'TableWrites.cs') |
    ForEach-Object { Join-Path $PSScriptRoot $_ }
$assembly = Join-Path $Output 'MakerAttestation.Backend.dll'
& $compiler /nologo /noconfig /nostdlib+ /target:library /langversion:7.3 /deterministic+ /optimize+ /warnaserror+ "/keyfile:$Key" "/out:$assembly" $references $source
if ($LASTEXITCODE -ne 0) { throw 'Plugin build failed.' }
if ($Test) {
    $exe = Join-Path $Output 'MakerAttestation.Backend.Tests.exe'
    & $compiler /nologo /noconfig /nostdlib+ /target:exe /langversion:7.3 /warnaserror+ "/out:$exe" $references $source (Join-Path $PSScriptRoot 'Tests.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Test build failed.' }
    Copy-Item (Join-Path $sdk '*.dll') $Output -Force
    & $exe
    if ($LASTEXITCODE -ne 0) { throw 'Backend tests failed.' }
}
Write-Output "Built $assembly"
