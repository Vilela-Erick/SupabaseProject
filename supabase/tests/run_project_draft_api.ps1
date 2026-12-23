param(
  [ValidateSet('project_draft_api.test.mjs', 'project_design_api.test.mjs', 'project_planning_api.test.mjs', 'mvp_browser.test.mjs')]
  [string]$TestFile = 'project_draft_api.test.mjs'
)
# Run the real Auth/PostgREST integration test from Windows against Ubuntu WSL.
# Local credentials are passed only to the test process and never printed.
$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if ($repository -notmatch '^[A-Za-z]:') {
  throw 'Run from a repository on a Windows drive mounted in WSL.'
}
$linuxPath = '/mnt/' + $repository.Substring(0, 1).ToLowerInvariant() +
  $repository.Substring(2).Replace('\', '/')
$localLines = @(wsl.exe -d Ubuntu --cd $linuxPath -- bash -c 'test ! -f supabase/.temp/project-ref && ~/.local/bin/supabase status -o env 2>/dev/null' 2>$null)
if ($LASTEXITCODE -ne 0) {
  throw 'Could not read the isolated local Supabase parameters.'
}
$localValues = @{}
foreach ($entry in $localLines) {
  if ($entry -match '^(API_URL|ANON_KEY|PUBLISHABLE_KEY|SERVICE_ROLE_KEY|SECRET_KEY)=(.*)$') {
    $localValues[$Matches[1]] = $Matches[2].Trim().Trim('"')
  }
}
if ($localValues['API_URL'] -notin @('http://127.0.0.1:54321', 'http://localhost:54321')) {
  throw 'Refusing an endpoint other than the expected local Supabase instance.'
}
$publicKey = if ($localValues['ANON_KEY']) { $localValues['ANON_KEY'] } else { $localValues['PUBLISHABLE_KEY'] }
$serviceKey = if ($localValues['SERVICE_ROLE_KEY']) { $localValues['SERVICE_ROLE_KEY'] } else { $localValues['SECRET_KEY'] }
if (-not $publicKey -or -not $serviceKey) {
  throw 'Local test authentication keys are unavailable.'
}

$testExit = 1
Push-Location $repository
try {
  $env:INWU_LOCAL_TEST_URL = $localValues['API_URL']
  $env:INWU_LOCAL_TEST_PUBLISHABLE_KEY = $publicKey
  $env:INWU_LOCAL_TEST_SERVICE_KEY = $serviceKey
  node --experimental-transform-types --test (Join-Path $PSScriptRoot $TestFile)
  $testExit = $LASTEXITCODE
} finally {
  Remove-Item Env:INWU_LOCAL_TEST_URL, Env:INWU_LOCAL_TEST_PUBLISHABLE_KEY,
    Env:INWU_LOCAL_TEST_SERVICE_KEY -ErrorAction SilentlyContinue
  Pop-Location
}
exit $testExit
