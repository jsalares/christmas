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

If the repo is private, use a fine-grained read-only token as the password, as
in the portal's DEPLOY.md (step 0c, "Let the VM clone it").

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

## Updating later

```powershell
Set-Location C:\apps\christmas
git pull
npm install --omit=dev
Restart-Service ChristmasGames
```

## Changing the PIN

`AppEnvironmentExtra` replaces the whole environment block — repeat every variable:

```powershell
nssm set ChristmasGames AppEnvironmentExtra XMAS_PIN=<new PIN> PORT=4200 DATA_DIR=C:\apps\christmas\data
Restart-Service ChristmasGames
```

Every device is logged out and asks for the new PIN.
