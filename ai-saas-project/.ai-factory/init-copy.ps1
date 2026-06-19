<#
Init script to copy AI Factory templates into a new project.
Usage: from PowerShell in the target project folder run:
  & "path\to\.ai-factory\init-copy.ps1"
#>

param(
  # Set this to the local path where your .ai-factory templates are stored.
  # Default is empty to avoid leaking machine-specific paths. Pass -Source when invoking.
  [string]$Source = "",
  [string]$Target = "$(Get-Location)"
)

if ([string]::IsNullOrWhiteSpace($Source)) {
  Write-Output "ERROR: Please provide the path to your .ai-factory templates via -Source. Example: -Source 'C:\\path\\to\\.ai-factory'"
  exit 1
}

Write-Output "Copying AI Factory templates from $Source to $Target"

Copy-Item -Path "$Source\*" -Destination $Target -Recurse -Force

Write-Output "Done. Review files in $Target and adjust settings as needed."
