# Rackety

A tile-rummy game for 2 to 6 people, played in a phone or computer browser. No accounts, nothing to install.

One person taps **Start a new game** and sends the link. Everyone else taps it and types their name.

## Putting it online (once, about 10 minutes)

### 1. Create the free database

GitHub Pages only serves files, so the shared game lives in a free Firebase Realtime Database. Only you need a Google account.

1. Go to <https://console.firebase.google.com> and create a project. Any name works; you can turn Analytics off.
2. Find **Realtime Database** in the left menu (not "Firestore") and choose **Create Database**. Pick a location near you and **locked mode**.
3. On the **Rules** tab, replace everything with the contents of [`database.rules.json`](database.rules.json) and press **Publish**.
4. On the **Data** tab, copy the address at the top (like `https://something-default-rtdb.firebaseio.com`) and paste it between the quotes in [`config.js`](config.js).

The address is not a secret. The free plan needs no credit card and allows 100 connections at once.

### 2. Publish on GitHub Pages

1. Create a **public** GitHub repository and push this folder to it.
2. In the repository: **Settings → Pages → Deploy from a branch → `main` / `(root)` → Save**.
3. A minute later it is live at `https://YOUR-NAME.github.io/REPO-NAME/`.

### 3. Turn on the Admin page (optional)

The **Admin** button on the start page lists every game and can deactivate them. The password is kept by Firebase, never in this code.

1. In the Firebase console, open **Authentication → Get started**, then **Sign-in method → Email/Password → Enable → Save**.
2. On the **Users** tab, choose **Add user**. The email must be exactly `admin@rackety.example` (it is only a name, no mail is sent). Pick a long password; this is the Admin password.
3. Only after that, open **Realtime Database → Rules**, replace everything with the current [`database.rules.json`](database.rules.json) and press **Publish**.
4. In **Project settings → General**, copy the **Web API key** and paste it between the quotes of `RACKETY_API_KEY` in [`config.js`](config.js), then push. The key is not a secret.

You only type the password once per device: it stays signed in, across updates too, until you tap **Sign out**. To change the password, delete that user and add it again.

Deactivating ends a game for everyone in it and takes it off their start pages. Nothing is deleted, so it can be reactivated.

### 4. Slack notifications (optional)

The game can post in a Slack channel when it's somebody's turn. Everyone who wants them has to be in your Slack workspace.

1. At <https://api.slack.com/apps>, choose **Create New App → Pick features**, name it and pick your workspace. The only feature it needs is **Incoming Webhooks** (`incoming-webhook`); leave events empty.
2. Slack asks for a channel when it installs the app: pick one that all the players are in. Then, in the app's settings, open **Incoming Webhooks** and copy the webhook address. If there isn't one, turn the feature on and choose **Add New Webhook**.
3. In a game, open **☰ → Slack notifications**. Paste the address, fill in each player's Slack member ID (in Slack: their profile → ⋮ → **Copy member ID**), send a test message and press **Save**.

That device adds the same settings to every new game it starts. **Never put the address in this repository**: Slack switches off addresses it finds in public. It is stored with the game, so anyone with the game's link could find it and post in that channel, but not read anything. To revoke it, remove the webhook in the Slack app's settings.

## If someone drops out

- **Lost signal, locked phone, closed browser:** open the link again. The device remembers who they are, even mid-turn.
- **Different phone or browser:** open the link and tap your name.
- **Someone wandered off:** tap their name to skip their turn or remove them.

## House rules

- 14 tiles each; first play must total 30 or more from your own tiles; one tile taken if you can't play.
- With 5 or 6 players the set grows from 106 tiles to 160 so there are enough to go round.
- Stars (jokers) on the table can be moved freely, as long as everything is valid when you finish.
- If the tiles run out and everyone passes, the smallest rack wins.
- Score: losers lose what is left on their rack (a star is 30) and the winner gains the total.

## Reviewing a round

When a round ends, **Review my moves** compares each of your turns with the best move: the one that puts down the most tiles. Tap either to watch it. It stays on the table until you press Back, and you can watch it again or switch to the other one. It stays in the ☰ menu until the next round ends. If somebody had an older version of the game open, the round can't be reviewed, and the game says so.

## Updates

When there's a new version, anyone with an older copy open sees **Time to update** and one button to press. The game asks the site when it opens, when you come back to it and every 5 minutes, and waits while you're arranging tiles. As soon as somebody plays with the new version, the database refuses moves from older copies in that game.

## Good to know

This is built for people who trust each other. Anyone with a game's link can join it, and a determined person could use browser developer tools to see other racks.

## Developing

`npm run dev` serves the game at <http://localhost:5178> with an in-memory stand-in for Firebase, where the Admin password is `test`. `npm test` checks the rules.
To play as two people on one computer, open `localhost:5178` and `127.0.0.1:5178`.

Some files are the same as in [Cribbage](https://github.com/willyrk1/cribbage). `npm run shared` compares them if both projects' folders are next to each other, and `js/game.js` holds what differs.

`js/engine.js` is the rules, `js/net.js` the syncing, `js/version.js` and `js/update.js` the version check, `js/app.js` the screens, `js/motion.js` the animation, `js/pack.js` the order groups are shown in, `js/slack.js` the Slack messages, `js/history.js` the moves of a round, `js/solver.js` the best move for the review (`js/review-worker.js` runs it in the background). `js/qrcode.js` is qrcode-generator 1.4.4 by Kazuhiko Arase (MIT).
