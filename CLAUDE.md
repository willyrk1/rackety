# Rackety: notes for Claude sessions

Sessions don't see each other's conversations. Anything the next one needs to know goes here, in the README or in a commit message. This repository is public, so nothing private.

The README covers setup, house rules and what each file does.

## Testing

- Test on the local server (`npm run dev`, <http://localhost:5178>), never on the live database. It keeps everything in memory, and its Admin password is `test`. `LIVE=1` makes it use the real database, so leave that off.
- `npm test` covers the rules of the game only, so check screens and syncing in the browser.
- After changing dragging, scrolling, tile sizes or animation, use the `touch-testing` skill. It checks with real touch input at phone sizes in about a minute.
- If a live test is unavoidable, tell the user first, then ask them to deactivate the game on the Admin page afterwards. Games are never deleted automatically. One with only "Test A" and "Test B" in it is a leftover from an earlier session.

## Files shared with Cribbage

Cribbage (`C:\Code\cribbage`, <https://github.com/willyrk1/cribbage>) is a sister game that keeps its games in the same database. Some files are the same in both games: `js/net.js`, `js/slack.js`, `js/update.js`, `js/qrcode.js`, `tools/dev-server.mjs`, `tools/shared.mjs` and `tests/shared.test.mjs`. What differs between the games goes in `js/game.js`.

- After changing one, run `npm run shared -- copy` to copy it to Cribbage, then test, raise `VERSION` if players should have it, and commit in both. `npm test` fails while they differ.
- `npm run shared` lists the differences. Copying replaces the other game's files, so check first that the newer change isn't over there.
- Keep the files where they are. Browsers and GitHub hold on to old copies for some minutes after a push, so a page can briefly mix old and new files. `js/version.js` above all must not move: open copies look for it there.

## Publishing

- Pushing to `main` updates the live site, <https://willyrk1.github.io/rackety/>, in about a minute. There is no build step.
- The version is in four places: `VERSION` in `js/version.js`, `RULES` in `js/engine.js` and `js/history.js`, and `mixed` in `js/app.js`. Change them together (`npm test` checks). A browser that kept an old file is caught by the difference; in Cribbage, old rules under a new number once lost a card.
- Raise `VERSION` in `js/version.js` by 1 with every change players should have, above all to the rules or to what is stored in a game. That is what makes open copies ask to be updated. Never lower it: games remember the highest version that played in them and refuse older ones.
- `database.rules.json` is only a copy. Pushing it changes nothing until the user pastes it into Firebase (Realtime Database → Rules → Publish), so tell them whenever it changes, and keep the site working with the old rules until then.
- `tools/dev-server.mjs` imitates those rules by hand. Change both together. The real rules have no automated test.

## Reviewing a round

- The game keeps a short log of the round (`s.log`) and of the one before (`s.prev`). Everything has to fit in the rules' 20,000 characters, so keep it compact.
- Anything new that changes a rack or the table during a round must also call `record` in `js/engine.js`. A log that doesn't lead to how the round ended is thrown away, and the game says the round can't be reviewed.
- "Best" means most tiles, then fewest stars. `tests/review.test.mjs` compares the solver with trying everything. Six players with 3 or 4 stars is its slow case (about 2 seconds a turn on a PC), so time that after changing it.

## Admin page

- It lives at `#admin`. Real game codes have no vowels, so none can clash with it.
- The password exists only in Firebase Authentication, on the account `admin@rackety.example`. The database rules check that email, so keep it the same in `js/net.js`, the rules and the README. Never ask for the password.
- Each device keeps a Firebase refresh token in local storage and stays signed in until Sign out. The user asked for this: type the password once, never again because of a deploy.
- Deactivating sets `rooms/CODE/closed` to true. The rules then refuse moves, open games show "This game has ended", and start pages hide the game. It is reversible.
- The start page lists only games this device has joined (the newest five), not every game.
- The key and database address in `config.js` are meant to be public.
