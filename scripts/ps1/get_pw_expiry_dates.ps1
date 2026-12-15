<#
.SYNOPSIS
    Reports password expiry info for users listed in the $UserList data structure,
    retrieved from the specified domain.

.USAGE
    .\get_pw_expiry_dates.ps1
#>
$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# Ensure the ActiveDirectory module is available
Import-Module ActiveDirectory -ErrorAction Stop

# -------------------------------------------------------------------
# Configuration
# -------------------------------------------------------------------
$Domain = "ffa"   # Domain to pull users from

# User list: edit this data structure to control which users are checked
$UserList = @(
    "09429492"
    "09372515"
    "09405809"
    "09428129"
    "09431942"
    "09451711"
    "09456917"
    "09464925"
    "09465443"
    "09489690"
)

$results = foreach ($username in $UserList) {
    try {
        $user = Get-ADUser -Identity $username -Server $Domain -Properties DisplayName, PasswordExpired, PasswordLastSet, PasswordNeverExpires, Enabled

        if ($user.PasswordNeverExpires) {
            [PSCustomObject]@{
                UserName             = $user.SamAccountName
                DisplayName          = $user.DisplayName
                Enabled              = $user.Enabled
                PasswordNeverExpires = $true
                PasswordLastSet      = $null
                PasswordExpires      = "Never"
                DaysUntilExpiry      = $null
                Expired              = $false
            }
        }
        else {
            # Applies the MaxPwdAge policy of the specified domain
            $maxPwdAge = (Get-ADDefaultDomainPasswordPolicy -Identity $Domain).MaxPasswordAge
            $expires   = if ($null -ne $maxPwdAge) { $user.PasswordLastSet.Add($maxPwdAge) } else { $null }
            $daysLeft  = if ($expires) { [math]::Round(($expires - (Get-Date)).TotalDays) } else { $null }

            [PSCustomObject]@{
                UserName             = $user.SamAccountName
                DisplayName          = $user.DisplayName
                Enabled              = $user.Enabled
                PasswordNeverExpires = $false
                PasswordLastSet      = if ($user.PasswordLastSet) { $user.PasswordLastSet.ToString("yyyy-MM-dd HH:mm:ss") } else { "Never Set" }
                PasswordExpires      = if ($expires) { $expires.ToString("yyyy-MM-dd HH:mm:ss") } else { "Unknown" }
                DaysUntilExpiry      = $daysLeft
                Expired              = $user.PasswordExpired
            }
        }
    }
    catch {
        [PSCustomObject]@{
            UserName             = $username
            DisplayName          = "ERROR"
            Enabled              = $null
            PasswordNeverExpires = $null
            PasswordLastSet      = $null
            PasswordExpires      = "User not found or error: $($_.Exception.Message)"
            DaysUntilExpiry      = $null
            Expired              = $null
        }
    }
}

# Output results as JSON (only output)
$results | ConvertTo-Json -Depth 3