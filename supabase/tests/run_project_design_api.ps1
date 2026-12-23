# Use the same local-only credential guard as the draft API integration test.
& (Join-Path $PSScriptRoot 'run_project_draft_api.ps1') -TestFile 'project_design_api.test.mjs'
exit $LASTEXITCODE
