<#
.SYNOPSIS
Checks the Docker Compose application's HTTP entry point and built React assets.

.DESCRIPTION
Verifies the packaging slice of D1-01 (EN-08 and EN-10) through the same HTTP
origin used by a browser. Run this after starting the matching Compose project.

.PARAMETER Port
Host TCP port published by Docker Compose.
#>
param(
    [ValidateRange(1, 65535)]
    [int]$Port = 8081
)

$ErrorActionPreference = 'Stop'

# Open the application's entry point through the published host port.
$origin = [uri]"http://127.0.0.1:$Port/"
$page = Invoke-WebRequest -Uri $origin -TimeoutSec 5

# Confirm the page links to a built JavaScript asset on the same origin.
if ($page.StatusCode -ne 200 -or $page.Content -notmatch '<title>KeyHarbor \| Game marketplace</title>') {
    throw "Expected the marketplace page at $origin."
}
$script = [regex]::Match($page.Content, 'src="(?<path>/assets/[^"\s]+\.js)"')
if (-not $script.Success) {
    throw 'The page is missing its built React entry script.'
}

# Load the entry script to verify that the Go server includes the build output.
$asset = Invoke-WebRequest -Uri ([uri]::new($origin, $script.Groups['path'].Value)) -TimeoutSec 5
if ($asset.StatusCode -ne 200 -or $asset.Headers['Content-Type'] -notmatch 'javascript') {
    throw 'Expected a JavaScript response for the built React entry script.'
}

Write-Output 'Marketplace page and React asset are available on the same origin.'
