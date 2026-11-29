# Christmas Games Night 🎄

The With Love Bridal & With Love Rack Christmas party app: teams of two rotate
through four stations (Connect 4, Jenga, Cornhole, Mini Putt Pong), the app
suggests every next match, and a live racing-bar leaderboard runs on the TV.
The winners get a podium finale, and the prize is a $200 LCBO gift card.
The White Elephant gift-order draw is built in too.

- **`/tv`** — the TV laptop: leaderboard, stations board, white elephant draw,
  result splashes, podium finale. Space bar drives it.
- **`/control`** — Jason's phone: add teams (with caricature upload), start
  matches, enter results, fix history, evenness tracker, start the finale, run
  the gift draw.

Node.js + Express + SQLite (`better-sqlite3`), plain HTML/JS front end, live
updates over Server-Sent Events. Every change is written to SQLite immediately,
so a refresh or a laptop hiccup loses nothing. All pages and data sit behind a
PIN.

## Rules as built

- **Scoring:** win 3, tie 2, loss 1. Leaderboard ranks by points. Teams level on
  points are ordered by point differential (total score margin) during the night.
- **Sudden-death tiebreakers:** once all games are done, any tie on points that
  affects the podium (top 3) is settled by a sudden-death game before the Final
  unlocks. The team with the better point differential picks which station game
  to play, and the winner takes the higher place. A sudden-death game can't end
  in a tie and scores no points. Three or more teams tied play a ladder: the two
  worst differentials play first, and the winner moves up to face the next team.
- **Raw scores:** Cornhole (points) and Mini Putt Pong (cups sunk) take an
  optional score. Typing it picks the winner (higher wins), and you can still
  override. Connect 4 and Jenga are win/lose only.
- **Matchmaking:** for each free station, among Active teams not playing and
  under the games-per-team target: fewest games first, then teams that haven't
  played that station, then opponents not yet faced, then longest-waiting.
  When the best option is a rematch or a repeat station, the phone says so,
  so you can wait for another station to free up instead.
- **Fill-in:** when one team is left short and nobody else needs games, the app
  suggests a match against anyone, and it counts only for the short team.
- **Final:** locked until every Active team has the same number of games and
  nothing is in progress. Away teams don't block it, and Out teams are excluded.
  The podium shows the top three non-Out teams.

## Run locally

```powershell
npm install
$env:XMAS_PIN = "1234"; $env:COOKIE_SECURE = "0"; npm start
```

Open http://localhost:4200. Tests: `npm test`.

| Env var | Default | |
| --- | --- | --- |
| `XMAS_PIN` | — (required) | PIN for every device |
| `PORT` | `4200` | |
| `BIND_HOST` | `127.0.0.1` | Caddy reaches it over loopback |
| `DATA_DIR` | `./data` | SQLite db + uploaded caricatures |
| `COOKIE_SECURE` | on | set `0` only for plain-http local testing |

Deployment and one-command updates (with automatic backup and rollback): see [DEPLOY.md](DEPLOY.md).
