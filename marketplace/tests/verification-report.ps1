<#
.SYNOPSIS
Redacts test credentials and authentication values from verification output.
#>
function Protect-VerificationText {
    param([string]$Text)

    foreach ($secret in @($env:MARKETPLACE_DB_PASSWORD, $env:DATABASE_URL, $env:POSTMAN_API_KEY, $env:GITHUB_TOKEN)) {
        if ($secret) {
            $Text = $Text.Replace($secret, '[REDACTED]')
        }
    }
    $Text = $Text -replace '(?i)\b(postgres(?:ql)?://)[^\s''"]+', '$1[REDACTED]'
    $Text -replace '(?im)(\b(?:authorization|cookie|set-cookie|pgpassword|postgres_password|password|api[_-]?key|token)\b\s*[:=]\s*).+$', '$1[REDACTED]'
}

<#
.SYNOPSIS
Appends allowlisted response metadata to the per-suite HTTP diagnostic log.
#>
function Write-MarketplaceHttpEvidence {
    param(
        [string]$Suite,
        [uri]$Uri,
        [int]$Status,
        [string]$ContentType,
        [hashtable]$Summary
    )

    if (-not $env:MARKETPLACE_TEST_DIAGNOSTICS) {
        return
    }
    $event = [ordered]@{
        method = 'GET'
        url = $Uri.GetLeftPart([UriPartial]::Path)
        status = $Status
        response = @{ contentType = $ContentType; summary = $Summary }
    }
    $path = Join-Path $env:MARKETPLACE_TEST_DIAGNOSTICS "http-$Suite.jsonl"
    Add-Content -LiteralPath $path -Encoding utf8 -Value ($event | ConvertTo-Json -Compress -Depth 4)
}

<#
.SYNOPSIS
Writes an Allure result for a PowerShell verification outside the test runners.
#>
function Write-MarketplaceCheckResult {
    param(
        [string]$Name,
        [long]$Start,
        [string]$Status,
        [string]$Message,
        [string[]]$Evidence
    )

    $uuid = [guid]::NewGuid().ToString()
    $stop = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $result = @{
        uuid = $uuid
        name = $Name
        fullName = "Local foundation > $Name"
        stage = 'finished'
        status = $Status
        start = $Start
        stop = $stop
        labels = @(
            @{ name = 'epic'; value = 'Marketplace' }
            @{ name = 'feature'; value = 'Local foundation' }
            @{ name = 'story'; value = $Name }
            @{ name = 'tag'; value = 'integration' }
        )
    }
    if ($Status -ne 'passed') {
        $result.statusDetails = @{ message = $Message }
        if ($Evidence) {
            $source = "$uuid-attachment.txt"
            Set-Content -LiteralPath (Join-Path $env:MARKETPLACE_ALLURE_RESULTS $source) -Encoding utf8 -Value $Evidence
            $result.attachments = @(@{ name = 'Verification output'; source = $source; type = 'text/plain' })
        }
    }
    Set-Content -LiteralPath (Join-Path $env:MARKETPLACE_ALLURE_RESULTS "$uuid-result.json") -Encoding utf8 -Value ($result | ConvertTo-Json -Depth 6)
}
