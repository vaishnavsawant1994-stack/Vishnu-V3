param(
    [string]$ResultsPath = 'artifacts/direct-home-qualification/results.json',
    [string[]]$Only = @(),
    [switch]$WithLocalModel,
    [switch]$WithLiveWorkflows
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$tempRoot = (Resolve-Path $env:TEMP).Path
$runRoot = Join-Path $tempRoot ("vishnu-direct-home-qualification-" + [guid]::NewGuid().ToString('N'))
$resultsFile = if ([System.IO.Path]::IsPathRooted($ResultsPath)) {
    [System.IO.Path]::GetFullPath($ResultsPath)
} else {
    [System.IO.Path]::GetFullPath((Join-Path $repoRoot $ResultsPath))
}
$resultsDirectory = Split-Path -Parent $resultsFile
$null = New-Item -ItemType Directory -Force -Path $runRoot, $resultsDirectory

if (-not $runRoot.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to use a Direct Home qualification directory outside TEMP: $runRoot"
}

$cases = @(
    @{ Name = 'direct_home_accessibility_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_agent_catalog_actions_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_agent_chat_history_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_agent_team_deployment_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_ai_routes_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_ambient_retention_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_appearance_summary_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_assign_work_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_capability_management_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_chat_composer_visibility_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_chat_source_links_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_command_context_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_control_inventory_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_device_details_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_file_navigation_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_global_search_actions_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_home_actions_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_knowledge_availability_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_knowledge_formats_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_mobile_forge_navigation_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_os_command_catalog_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_context_optin_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_folders_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_walkthrough_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_wizard_plan_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_workplan_hold_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_recovery_overview_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_sensorium_console_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_settings_accessibility_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_settings_mobile_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_settings_navigation_race_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_settings_system_refresh_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_skills_lab_approval_handoff_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_skills_lab_reauth_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_standalone_navigation_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_today_recurrence_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_visualize_delete_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_visualize_sources_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_voice_ai_settings_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_voice_lab_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_auto_sync_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_backup_restore_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_recommendation_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_normal_auth_browser'; DirectHome = $false; DisableLab = $false },
    @{ Name = 'direct_home_access_bypass_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_main_modules_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_secondary_route_accessibility_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_mobile_control_reachability_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_skills_lab_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_skills_lab_optout_browser'; DirectHome = $true; DisableLab = $true },
    @{ Name = 'direct_home_agent_capability_flow_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_agent_instance_flow_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_agent_skill_assignment_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_automations_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_conversations_new_chat_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_conversation_archive_delete_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_conversation_retention_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_data_sections_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_data_storage_policy_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_data_entity_policy_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_file_trash_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_projects_task_flow_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_approval_flow_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_card_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_file_upload_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_drive_refresh_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_canonical_workspace_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_surfaces_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_studio_diagram_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_notifications_settings_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_task_reminder_delivery_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_scheduled_workflow_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_attachment_consent_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_knowledge_new_note_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_knowledge_library_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_memory_lifecycle_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_module_navigation_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_secondary_route_inventory_browser'; DirectHome = $true; DisableLab = $false }
)
$localModelCases = @(
    @{ Name = 'direct_home_agent_local_model_chat_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_local_model_chat_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_knowledge_question_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_project_workplan_generation_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_product_component_preview_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_skills_lab_local_model_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_chat_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_recommendation_model_browser'; DirectHome = $true; DisableLab = $false }
)
$liveWorkflowCases = @(
    @{ Name = 'direct_home_mission_control_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_notifications_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_products_live_browser'; DirectHome = $true; DisableLab = $false; LocalProductTestSigning = $true },
    @{ Name = 'direct_home_skills_lab_governed_live_browser'; DirectHome = $true; DisableLab = $false; GovernedSkills = $true },
    @{ Name = 'direct_home_workspace_studio_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_workspace_work_evidence_live_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_microphone_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_live_voice_local_browser'; DirectHome = $true; DisableLab = $false },
    @{ Name = 'direct_home_local_media_browser'; DirectHome = $true; DisableLab = $false }
)
if ($WithLocalModel) {
    if ([string]::IsNullOrWhiteSpace($env:LOCAL_AI_MODEL)) { $env:LOCAL_AI_MODEL = 'llama3.2:latest' }
    $cases += $localModelCases
}
if ($WithLiveWorkflows) { $cases += $liveWorkflowCases }
$missingScripts = @($cases | Where-Object { -not (Test-Path -LiteralPath (Join-Path (Join-Path $repoRoot 'tests') ($_.Name + '.mjs'))) })
if ($missingScripts.Count -gt 0) { throw "Qualification case script(s) not found: $($missingScripts.Name -join ', ')" }
if ($Only.Count -eq 1 -and $Only[0].Contains(',')) {
    $Only = @($Only[0].Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
if ($Only.Count -gt 0) {
    $unknown = @($Only | Where-Object { $_ -notin $cases.Name })
    if ($unknown.Count -gt 0) { throw "Unknown Direct Home qualification case(s): $($unknown -join ', ')" }
    $cases = @($cases | Where-Object { $_.Name -in $Only })
}
$caseFileNames = @($cases | ForEach-Object { "$($_.Name).mjs" })
$results = [System.Collections.Generic.List[object]]::new()
$browserScripts = @(Get-ChildItem (Join-Path $repoRoot 'tests') -Filter 'direct_home_*.mjs' -File | Where-Object { $_.Name -match '_browser\.mjs$' } | Sort-Object Name)
$syntaxFailures = [System.Collections.Generic.List[object]]::new()

foreach ($browserScript in $browserScripts) {
    $syntaxOutput = & node --check $browserScript.FullName 2>&1
    if ($LASTEXITCODE -ne 0) {
        $syntaxFailures.Add([ordered]@{ name = $browserScript.Name; output = ($syntaxOutput | Out-String).Trim() })
    }
}

function Save-Results {
    $dirtyState = @(& git -C $repoRoot status --porcelain)
    $payload = [ordered]@{
        generated_at = [DateTimeOffset]::UtcNow.ToString('o')
        branch = (& git -C $repoRoot branch --show-current).Trim()
        commit = (& git -C $repoRoot rev-parse HEAD).Trim()
        worktree = if ($dirtyState.Count -gt 0) { 'dirty' } else { 'clean' }
        bind_host = '127.0.0.1'
        local_model_qualification = [bool]$WithLocalModel
        local_ai_model = if ($WithLocalModel) { $env:LOCAL_AI_MODEL } else { $null }
        browser_script_syntax_count = $browserScripts.Count
        browser_script_syntax_failures = @($syntaxFailures)
        runtime_case_names = @($script:caseFileNames)
        not_in_runtime_matrix = @($browserScripts | Where-Object { $_.Name -notin $script:caseFileNames } | ForEach-Object { $_.Name })
        cases = @($results)
    }
    $payload | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $resultsFile -Encoding utf8
}

function Get-FreeLoopbackPort {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    try {
        $listener.Start()
        return [int]$listener.LocalEndpoint.Port
    } finally {
        $listener.Stop()
    }
}

function Stop-QualificationServer([System.Diagnostics.Process]$Process) {
    if ($null -eq $Process -or $Process.HasExited) { return }
    $null = & taskkill.exe /PID $Process.Id /T /F 2>$null
    try { $Process.WaitForExit(10000) | Out-Null } catch { }
}

try {
    if ($syntaxFailures.Count -gt 0) {
        Save-Results
        throw "Direct Home browser syntax check failed for $($syntaxFailures.Count) script(s)."
    }
    for ($index = 0; $index -lt $cases.Count; $index++) {
        $case = $cases[$index]
        $port = Get-FreeLoopbackPort
        $caseData = Join-Path $runRoot $case.Name
        $stdout = Join-Path $resultsDirectory "$($case.Name).server.stdout.log"
        $stderr = Join-Path $resultsDirectory "$($case.Name).server.stderr.log"
        $browserStdout = Join-Path $resultsDirectory "$($case.Name).browser.stdout.log"
        $browserStderr = Join-Path $resultsDirectory "$($case.Name).browser.stderr.log"
        $launcher = Join-Path $repoRoot 'scripts/start_web_dev.ps1'
        $venvPython = Join-Path $repoRoot '.venv\Scripts\python.exe'
        if (-not (Test-Path -LiteralPath $venvPython -PathType Leaf)) {
            throw "Direct Home qualification requires the repository virtual environment at $venvPython."
        }
        Remove-Item -LiteralPath $stdout, $stderr, $browserStdout, $browserStderr -Force -ErrorAction SilentlyContinue
        $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$launcher`" -DataDirectory `"$caseData`" -Port $port -PythonExecutable `"$venvPython`""
        if ($case.DirectHome) { $arguments += ' -DirectHome' }
        if ($case.DisableLab) { $arguments += ' -DisableIntelligenceLab' }
        if ($case.GovernedSkills) { $arguments += ' -EnableGovernedSkills' }
        if ($case.LocalProductTestSigning) { $arguments += ' -EnableLocalProductTestSigning' }

        $server = $null
        $started = [DateTimeOffset]::UtcNow
        $status = 'failed'
        $outputText = ''
        $exitCode = 1
        try {
            $powerShell = Get-Command 'pwsh.exe' -ErrorAction SilentlyContinue
            if (-not $powerShell) { $powerShell = Get-Command 'powershell.exe' -ErrorAction Stop }
            $server = Start-Process -FilePath $powerShell.Source -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
            $ready = $false
            for ($attempt = 0; $attempt -lt 90; $attempt++) {
                if ($server.HasExited) {
                    $serverError = if (Test-Path -LiteralPath $stderr) { (Get-Content -LiteralPath $stderr -Raw).Trim() } else { '' }
                    throw "Direct Home server exited before readiness (exit $($server.ExitCode)). $serverError"
                }
                try {
                    $null = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/health" -TimeoutSec 2
                    $ready = $true
                    break
                } catch {
                    Start-Sleep -Seconds 1
                }
            }
            if (-not $ready) { throw "Direct Home server did not become healthy on loopback port $port." }
            if ($server.HasExited) { throw 'Direct Home server exited immediately after health readiness.' }

            $env:PWA_PREVIEW_URL = "http://127.0.0.1:$port"
            $env:DIRECT_HOME_TEST_DATA_DIR = $caseData
            $testPath = Join-Path $repoRoot "tests/$($case.Name).mjs"
            $node = Get-Command 'node.exe' -ErrorAction Stop
            $nodeArguments = "`"$testPath`""
            Write-Host "[$($index + 1)/$($cases.Count)] running $($case.Name)"
            $browserProcess = Start-Process -FilePath $node.Source -ArgumentList $nodeArguments -WorkingDirectory $repoRoot -PassThru -WindowStyle Hidden -RedirectStandardOutput $browserStdout -RedirectStandardError $browserStderr
            if (-not $browserProcess.WaitForExit(300000)) {
                Stop-QualificationServer $browserProcess
                throw "Browser journey exceeded the 300 second case timeout. Logs: $browserStdout; $browserStderr"
            }
            $exitCode = $browserProcess.ExitCode
            $browserOutput = [System.Collections.Generic.List[string]]::new()
            foreach ($browserLog in @($browserStdout, $browserStderr)) {
                if (Test-Path -LiteralPath $browserLog) {
                    $browserText = [IO.File]::ReadAllText($browserLog)
                    if (-not [string]::IsNullOrWhiteSpace($browserText)) { $browserOutput.Add($browserText.Trim()) }
                }
            }
            $outputText = [string]::Join("`n", $browserOutput)
            if ($exitCode -eq 0) {
                if ($outputText -match '(?m)^Skipped(?:\s|:)') { $status = 'skipped' }
                else { $status = 'passed' }
            }
        } catch {
            $outputText = (($_.ToString()) + "`n" + $outputText).Trim()
        } finally {
            Stop-QualificationServer $server
        }

        $results.Add([ordered]@{
            name = $case.Name
            direct_home_enabled = [bool]$case.DirectHome
            lab_enabled = ([bool]$case.DirectHome -and -not $case.DisableLab)
            port = $port
            status = $status
            exit_code = $exitCode
            duration_seconds = [Math]::Round(([DateTimeOffset]::UtcNow - $started).TotalSeconds, 2)
            output = $outputText
            server_stdout = [System.IO.Path]::GetFileName($stdout)
            server_stderr = [System.IO.Path]::GetFileName($stderr)
            browser_stdout = [System.IO.Path]::GetFileName($browserStdout)
            browser_stderr = [System.IO.Path]::GetFileName($browserStderr)
        })
        Save-Results
        Write-Host "[$status] $($case.Name) ($port)"
        if ($outputText) { Write-Host $outputText }
        Remove-Item Env:PWA_PREVIEW_URL -ErrorAction SilentlyContinue
        Remove-Item Env:DIRECT_HOME_TEST_DATA_DIR -ErrorAction SilentlyContinue
    }
} finally {
    Remove-Item Env:PWA_PREVIEW_URL -ErrorAction SilentlyContinue
    Remove-Item Env:DIRECT_HOME_TEST_DATA_DIR -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $runRoot) {
        $resolved = (Resolve-Path -LiteralPath $runRoot).Path
        if (-not $resolved.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Refusing to remove a qualification path outside TEMP: $resolved"
        }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}

$failures = @($results | Where-Object { $_.status -eq 'failed' })
$skipped = @($results | Where-Object { $_.status -eq 'skipped' })
$passed = @($results | Where-Object { $_.status -eq 'passed' })
Write-Host "Direct Home qualification: $($passed.Count)/$($results.Count) passed; $($skipped.Count) skipped; $($failures.Count) failed. Results: $resultsFile"
if ($failures.Count -gt 0 -or $skipped.Count -gt 0) { exit 1 }
