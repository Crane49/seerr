# Helpers shared by the Windows build scripts.

function Invoke-Checked {
  param([string]$File, [string[]]$Arguments)
  Write-Host "> $File $($Arguments -join ' ')" -ForegroundColor Cyan
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$File exited with code $LASTEXITCODE" }
}

function Get-VerifiedDownload {
  param([string]$Url, [string]$Path, [string]$Sha256)
  if (-not (Test-Path $Path)) {
    Write-Host "Downloading $Url"
    Invoke-WebRequest -Uri $Url -OutFile $Path -UseBasicParsing
  }
  $actual = (Get-FileHash -Algorithm SHA256 $Path).Hash.ToLowerInvariant()
  if ($actual -ne $Sha256.ToLowerInvariant()) {
    Remove-Item $Path -Force
    throw "Checksum mismatch for $Url (expected $Sha256, got $actual)"
  }
}
