<#
.SYNOPSIS
    Starts a lightweight local web server for this project using built-in Windows PowerShell.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\server.ps1
    powershell -ExecutionPolicy Bypass -File .\server.ps1 -Port 3000
#>
param(
    [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
$Root = [System.IO.Path]::GetFullPath($PSScriptRoot)

$MimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".svg"  = "image/svg+xml"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".jpeg" = "image/jpeg"
    ".webp" = "image/webp"
    ".ico"  = "image/x-icon"
    ".txt"  = "text/plain; charset=utf-8"
}

$listener = New-Object System.Net.HttpListener
$prefix = "http://localhost:$Port/"
$listener.Prefixes.Add($prefix)

try {
    $listener.Start()
} catch {
    Write-Error "Could not start server on $prefix. Try another port, e.g.: powershell -ExecutionPolicy Bypass -File .\server.ps1 -Port 8081`nDetails: $($_.Exception.Message)"
    exit 1
}

Write-Host "Local server is running at $prefix"
Write-Host "Serving folder: $Root"
Write-Host "Press Ctrl+C to stop the server."

try {
    while ($listener.IsListening) {
        try {
            $context = $listener.GetContext()
        } catch {
            break
        }

        $request = $context.Request
        $response = $context.Response

        try {
            $rawPath = [System.Uri]::UnescapeDataString($request.Url.AbsolutePath)
            if ([string]::IsNullOrWhiteSpace($rawPath) -or $rawPath -eq "/") {
                $rawPath = "/index.html"
            }

            $relativePath = $rawPath.TrimStart("/") -replace "/", "\"
            $candidatePath = [System.IO.Path]::GetFullPath((Join-Path $Root $relativePath))

            $rootWithSep = if ($Root.EndsWith("\")) { $Root } else { "$Root\" }
            if (-not $candidatePath.StartsWith($rootWithSep, [System.StringComparison]::OrdinalIgnoreCase)) {
                $response.StatusCode = 403
                $bytes = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
                $response.ContentType = "text/plain; charset=utf-8"
                $response.ContentLength64 = $bytes.Length
                if ($request.HttpMethod -ne "HEAD") {
                    $response.OutputStream.Write($bytes, 0, $bytes.Length)
                }
            } else {
                if (Test-Path -LiteralPath $candidatePath -PathType Container) {
                    $candidatePath = Join-Path $candidatePath "index.html"
                }

                if (-not (Test-Path -LiteralPath $candidatePath -PathType Leaf)) {
                    $response.StatusCode = 404
                    $bytes = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
                    $response.ContentType = "text/plain; charset=utf-8"
                    $response.ContentLength64 = $bytes.Length
                    if ($request.HttpMethod -ne "HEAD") {
                        $response.OutputStream.Write($bytes, 0, $bytes.Length)
                    }
                } else {
                    $ext = [System.IO.Path]::GetExtension($candidatePath).ToLowerInvariant()
                    $response.ContentType = if ($MimeTypes.ContainsKey($ext)) {
                        $MimeTypes[$ext]
                    } else {
                        "application/octet-stream"
                    }
                    $response.Headers["Cache-Control"] = "no-cache"

                    $fileBytes = [System.IO.File]::ReadAllBytes($candidatePath)
                    $response.ContentLength64 = $fileBytes.Length
                    if ($request.HttpMethod -ne "HEAD") {
                        $response.OutputStream.Write($fileBytes, 0, $fileBytes.Length)
                    }
                }
            }
        } catch {
            try {
                $response.StatusCode = 500
            } catch {}
        } finally {
            try {
                $response.Close()
            } catch {}
        }
    }
} finally {
    if ($listener.IsListening) {
        $listener.Stop()
    }
    $listener.Close()
}
