# Deploying to the Kamatera VM — christmas.withlovebridalboutique.ca

Same pattern as the consultant portal: the app runs as an NSSM Windows service
on `127.0.0.1:4200`, and the Caddy that's already on the VM terminates HTTPS in
front of it.

```
TV laptop / phone ──HTTPS:443──> Caddy ──HTTP──> 127.0.0.1:4200 (games night)
```

Run everything below in an **elevated PowerShell on the VM** unless it says otherwise.

---

## 1. DNS — add the subdomain

In your DNS provider (wherever `portal` was added), add one record:

- **Type:** `A`
- **Name:** `christmas` ← just this word, not the full hostname
- **Value:** the VM's public IP (the same one `portal` points at)
- **TTL:** 600 seconds

Check from any machine:

```powershell
nslookup christmas.withlovebridalboutique.ca
```

It should return the same address as `nslookup portal.withlovebridalboutique.ca`.

Ports 80/443 are already open for Caddy, so there's nothing to do on the firewall.

## 2. Get the code onto the VM

```powershell
git clone https://github.com/jsalares/christmas.git C:\apps\christmas
Set-Location C:\apps\christmas
npm install --omit=dev
```

The repo is public, so no token or password is needed (and pulls over SSH just
work). If you ever make it private, use a fine-grained read-only token as in the
portal's DEPLOY.md (step 0c). Note that a token stored in Windows Credential
Manager is **not** available in an SSH session, so remote updates would need a
GitHub deploy key on the VM instead.

`better-sqlite3` downloads a prebuilt binary for Windows — no compiler needed.
Node 20 or newer is required (`node -v`).

## 3. Pick a PIN

```powershell
node -e "console.log(require('crypto').randomInt(1000, 9999))"
```

This is what you type once on the TV laptop and once on your phone. Each device
stays unlocked for 60 days.

## 4. Smoke-test in the foreground

```powershell
$env:XMAS_PIN = "<your PIN>"
$env:PORT = "4200"
$env:DATA_DIR = "C:\apps\christmas\data"
npm start
```

Expect:

```
Christmas Games Night running at http://127.0.0.1:4200 — 0 team(s), 4 games per team. Data: C:\apps\christmas\data
```

`Ctrl+C` to stop.

## 5. Install as a Windows service

```powershell
nssm install ChristmasGames "C:\Program Files\nodejs\node.exe" "server.mjs"
nssm set ChristmasGames AppDirectory "C:\apps\christmas"
nssm set ChristmasGames AppEnvironmentExtra XMAS_PIN=<your PIN> PORT=4200 DATA_DIR=C:\apps\christmas\data
nssm set ChristmasGames AppStdout "C:\apps\christmas\games.log"
nssm set ChristmasGames AppStderr "C:\apps\christmas\games.log"
nssm set ChristmasGames Start SERVICE_AUTO_START
nssm start ChristmasGames
Get-Service ChristmasGames
```

## 6. Add it to Caddy

Append this block to `C:\caddy\Caddyfile` (leave the existing `portal` block alone):

```
christmas.withlovebridalboutique.ca {
	reverse_proxy localhost:4200
}
```

Then reload Caddy so it picks up the new site and fetches its certificate:

```powershell
Restart-Service Caddy
Get-Content C:\caddy\caddy.log -Tail 20   # look for "certificate obtained successfully"
```

Live updates use Server-Sent Events; Caddy streams them without extra config.

## 7. Verify (from your own machine)

```powershell
curl.exe -I https://christmas.withlovebridalboutique.ca
```

Expect `HTTP/2 200`. And the PIN gate must be closed:

```powershell
try { (Invoke-WebRequest "https://christmas.withlovebridalboutique.ca/api/state" -UseBasicParsing).StatusCode } catch { $_.Exception.Response.StatusCode.value__ }
```

Expect **401**.

## 8. On the night

- **TV laptop:** open `https://christmas.withlovebridalboutique.ca`, enter the PIN,
  choose **TV display**, click once to enable sound, press **F** for full screen.
  Keys: **Space** switches Leaderboard ↔ Stations (draws the next name on the
  White Elephant screen, and advances the podium during the finale),
  **1 / 2 / 3** jump to a view, **M** mutes.
- **Phone:** same URL → PIN → **Control**. Then *Share → Add to Home Screen* for an
  app-like icon.

### Before the party: clear test data

On the phone: **Board → Reset everything**, then type `RESET`. It wipes teams,
pictures, results, settings and white-elephant names on every screen at once. A
copy is saved first to `C:\apps\christmas\data\backups\reset-<time>\`.

Or from the VM. Everything lives in `C:\apps\christmas\data` (`games.db` +
`uploads\`):

```powershell
Stop-Service ChristmasGames
Remove-Item -Recurse C:\apps\christmas\data
Start-Service ChristmasGames
```

### Backups during the night

The database is a single SQLite file. To snapshot it mid-party:

```powershell
$d = "C:\apps\christmas\backup-$(Get-Date -Format HHmm)"; New-Item -ItemType Directory -Force $d | Out-Null; Copy-Item C:\apps\christmas\data\games.db* $d
```

(Copy all the `games.db*` files together — SQLite keeps recent writes in `games.db-wal`.)

## Updating (e.g. a bug fix on the night)

One command, in an elevated PowerShell on the VM:

```powershell
powershell -ExecutionPolicy Bypass -File C:\apps\christmas\scripts\update.ps1
```

What [`scripts/update.ps1`](scripts/update.ps1) does:

1. Checks GitHub. If there's nothing new it says so and stops — safe to run any time.
2. Stops the service and copies the database to `data\backups\update-<time>\`.
3. Pulls the new code (reinstalls packages only if they changed).
4. Starts the service and waits up to 20 s for it to answer.
5. **If anything fails, it rolls the code back** to the version that was running
   and restarts it, so a bad fix can't leave the party without a leaderboard.

The app is down for roughly 5–15 seconds. Teams, results, pictures, the finale
step and the white-elephant order all survive (they live in `data\`, which git
never touches). Phones and the TV reconnect on their own; reload them (F5 on the
TV laptop) if the fix changed what the screens look like.

If the script ever says "Still not running", read the log lines it prints and
`C:\apps\christmas\games.log`.

## Remote updates over SSH (optional, recommended for the party)

With this set up, an update is one command from your laptop, with no Remote
Desktop needed, and a Claude Code session on your laptop can run it for you
(it will ask before running anything on the server).

### On the VM (elevated PowerShell, once)

**1. Install and start the OpenSSH server** (built into Windows Server 2019+):

```powershell
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
Start-Service sshd
Set-Service -Name sshd -StartupType Automatic
Get-NetFirewallRule -Name OpenSSH-Server-In-TCP | Select-Object Name, Enabled   # created automatically; Enabled should be True
```

**2. Make PowerShell the SSH shell** (so the update command runs as written):

```powershell
New-ItemProperty -Path "HKLM:\SOFTWARE\OpenSSH" -Name DefaultShell -Value "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -PropertyType String -Force
```

### On your laptop (once)

**3. Make a key pair** — press Enter at the passphrase prompts for no passphrase,
or set one if you prefer to type it on every connect:

```powershell
ssh-keygen -t ed25519 -f $env:USERPROFILE\.ssh\kamatera_christmas -C "christmas-games-laptop"
Get-Content $env:USERPROFILE\.ssh\kamatera_christmas.pub
```

Copy the single line it prints (starts with `ssh-ed25519`). That's the **public**
key and is safe to paste anywhere. The file without `.pub` is the private key:
never copy it off your laptop.

### Back on the VM

**4. Authorise the key.** Your VM login is an administrator, and Windows OpenSSH
reads administrators' keys from one shared file, which must be locked down or
sshd ignores it:

```powershell
Add-Content -Path C:\ProgramData\ssh\administrators_authorized_keys -Value "<paste the ssh-ed25519 line here>"
icacls.exe C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"
```

**5. Turn off password logins over SSH** (keys only — this is what makes having
port 22 open safe). Open `C:\ProgramData\ssh\sshd_config` in Notepad (as
administrator), find the line `#PasswordAuthentication yes`, change it to:

```
PasswordAuthentication no
```

then:

```powershell
Restart-Service sshd
```

**6. Kamatera's cloud firewall:** if the server has one (see the portal's DEPLOY.md
§0b), allow inbound TCP **22** there too. If you'd rather not leave SSH open all
year, open it for the party week and close it afterwards. You can also limit it
to your own IP, but remember the party venue's IP will be different from the
office's.

### On your laptop again

**7. Add a shortcut name** — create or edit `%USERPROFILE%\.ssh\config` (no file
extension) and add:

```
Host christmas-vm
    HostName <the VM's public IP>
    User <your VM administrator username>
    IdentityFile ~/.ssh/kamatera_christmas
```

**8. Test it:**

```powershell
ssh christmas-vm hostname
```

The first time it asks to confirm the server's fingerprint — type `yes`. You
should get the VM's name back with no password prompt.

### Updating from the laptop

```powershell
ssh christmas-vm "powershell -ExecutionPolicy Bypass -File C:\apps\christmas\scripts\update.ps1"
```

Same script, same backup and automatic rollback, just run remotely.

**If `ssh christmas-vm` asks for a password:** the key isn't being accepted.
For administrator accounts Windows only reads
`C:\ProgramData\ssh\administrators_authorized_keys` (step 4) — a key placed in
`C:\Users\<you>\.ssh\authorized_keys` is ignored. Re-check the pasted line and
re-run the `icacls` command; sshd silently skips the file if its permissions are
too open.

**If it says access is denied stopping the service:** the account in
`User` isn't a VM administrator — use the same login you use for Remote Desktop.

## Changing the PIN

`AppEnvironmentExtra` replaces the whole environment block — repeat every variable:

```powershell
nssm set ChristmasGames AppEnvironmentExtra XMAS_PIN=<new PIN> PORT=4200 DATA_DIR=C:\apps\christmas\data
Restart-Service ChristmasGames
```

Every device is logged out and asks for the new PIN.
