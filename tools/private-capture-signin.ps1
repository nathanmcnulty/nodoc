#Requires -Version 7.6
# Signs in with a non-exportable Key Vault passkey and writes only Entra session cookies to stdout.
# The caller supplies a short-lived Key Vault token; no secret or cookie is written to disk or logs.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$InformationPreference = 'SilentlyContinue'

$tenant = $env:CAPTURE_TENANT_ID
if ($tenant -notmatch '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') { exit 3 }
$clientId = $env:CAPTURE_SIGNIN_CLIENT_ID
$redirect = 'https://login.microsoftonline.com/common/oauth2/nativeclient'
$authUrl = "https://login.microsoftonline.com/$tenant/oauth2/v2.0/authorize?client_id=$clientId&response_type=code&redirect_uri=$([uri]::EscapeDataString($redirect))&scope=openid%20profile"
$token = $env:CAPTURE_KEY_VAULT_TOKEN
Remove-Item Env:CAPTURE_KEY_VAULT_TOKEN

Import-Module $env:CAPTURE_PASSKEY_MODULE -Force
$result = Invoke-EntraPasskeyLogin -KeyFilePath $env:CAPTURE_PASSKEY_CREDENTIAL_PATH -KeyVaultAccessToken $token `
  -AuthUrl $authUrl -ConfirmApplication -ExpectedClientId $clientId -PassThru -IncludeAuthenticationSession `
  3>$null 4>$null 5>$null 6>$null
$token = $null
if (-not $result.Success -or -not $result.AuthenticationSession) { exit 4 }

$cookies = foreach ($cookie in $result.AuthenticationSession.Cookies.GetAllCookies()) {
  [ordered]@{
    name = $cookie.Name
    value = $cookie.Value
    domain = $cookie.Domain
    path = $cookie.Path
    secure = $cookie.Secure
    httpOnly = $cookie.HttpOnly
    expires = if ($cookie.Expires -gt [datetime]'2000-01-01') { ([datetimeoffset]$cookie.Expires.ToUniversalTime()).ToUnixTimeSeconds() } else { $null }
  }
}
[Console]::Out.Write((ConvertTo-Json -InputObject @($cookies) -Compress -Depth 3))
