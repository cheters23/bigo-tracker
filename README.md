# Big O Tracker (phone app)

A web app for an Android phone that tracks every player's actions at a live
fixed-limit Big O table, then builds per-player stats. It works offline and keeps
all data on the phone. Nothing in this folder touches the simulator.

## Files
- `index.html`, `style.css`, `app.js`: the screens
- `engine.js`: fixed-limit betting rules (whose turn, streets, cap, pot)
- `stats.js`: player stats (VPIP, preflop raise, limp then fold/call, 3-bet, flop bets, fold to bets, showdown)
- `db.js`: storage on the phone
- `sw.js`, `manifest.webmanifest`, icons: make it installable and work with no signal

## Exports
"Export everything" on the More tab makes `bigo-tracker-<date>.json`:
- `opponent_summary`: table-wide opponent averages (fractions 0-1), overall and by position,
  in the same terms as `config/profiles/typical_live.toml` (e.g. preflop raise, fold to flop bet).
- `players`, `hands`: the full record. Each hand = seats, button, stakes, the list of actions
  (F fold, X check, C call, B bet, R raise, A all-in), board and shown cards.
Photos (board, own cards, showdown) are saved with each hand on the phone only, not in exports.
Put exported files in `tracker\data\`. A later step can read them to tune the sim profile.

## Updating the app on the phone
Changes are published to GitHub Pages. The phone picks up the new version the next time
the app is opened with signal (close and reopen it once).
