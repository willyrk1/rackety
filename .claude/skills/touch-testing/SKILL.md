---
name: touch-testing
description: Checks tile dragging in Rackety with real touch and mouse input in headless Chrome at phone sizes. Use after any change to dragging, dropping, tapping, scrolling, tile sizes, layout or animation (js/app.js, js/motion.js, style.css), and when somebody reports that dragging feels wrong on a phone.
---

# Touch testing

```
node .claude/skills/touch-testing/scripts/check.mjs            # everything
node .claude/skills/touch-testing/scripts/check.mjs table      # only suites whose name contains "table"
```

Needs Node 22+ and Chrome or Edge (set `CHROME` to the program if it isn't found). Nothing to install. It starts its own dev servers on free ports, so it never touches the live database or a server you have running. The exit code is 1 if anything fails. It prints a folder of mid-drag screenshots: look at them, because a drag can land correctly and still look wrong.

| Suite | Covers |
|---|---|
| `rack 390x664`, `rack 360x560`, `rack 740x360` | Every drop lands exactly where shown, with 14, 24 and 32 tiles, on and off turn, wherever on the tile the finger is |
| `table` | Which group catches a tile, by touch and mouse, upright and sideways |
| `tidy` | Groups reordered on screen to fill the rows, staying put during a turn, and a tile still landing in the group it was dropped on |
| `gestures` | The tile is drawn where it will land, letting go below the rack, tapping, an update arriving mid-touch, scrolling an overfull table (by its strip, and by holding a tile at its edge but not by carrying one across), mouse |
| `replay …` | Replaying the last move: the old table, the tiles travelling, an unfinished turn put back, Stop, a move arriving meanwhile, a taken tile, the end of a round, reduced motion |
| `review …` | Reviewing a finished round: what was missed, watching either move, a new round starting meanwhile, a round that wasn't written down |
| `buttons …` | Taking a tile can't happen by tapping Undo, Start over or Stop replay once too often, and the buttons fit |
| `slack` | Setting up Slack, who gets told and when, refusals. Slack is faked inside the page, so nothing is posted |
| `updates` | Being asked to update: by the site, by a newer copy in the same game, not mid-turn, and playing on with the old database rules |

The rack suites ask for reduced motion to save time. The others run with animations on.

## Traps

- **Don't test touch with `dispatchEvent(new PointerEvent(...))`** or with the browser pane's clicks, which arrive as mouse. Made-up events skip the browser's own scrolling, cancelling and touch capture. They passed while real phones were failing. These scripts use `Input.dispatchTouchEvent`, which goes through all of that.
- **Test where the tile looks, not only where the finger is.** The first phone bug was a tile drawn above the finger but dropped underneath it. A test that aims with the finger can't see that.
- **Test full racks and short screens.** Problems showed up only once the tiles overflowed their space.
- **Don't look at the page after a fixed wait to catch something that comes and goes.** On a busy computer the look comes too late, and the check fails now and then. `clock.hold()` keeps a replay where it is until `clock.step()` or `clock.free()` (it holds every page timer of 1 to 5 seconds, so a check's own pauses go outside the page), `watch()` has the page do the counting, and `eventually()` waits for what is on its way. After a swipe, `settled()` waits out the glide.
- **Try a new check with `SLOW=2000` too.** It makes every look at the page up to that many milliseconds late (Bash: `SLOW=2000 node …/check.mjs review`). A check that fails only then will fail on a busy day.
- **This is Chrome, not a phone.** It can't prove Safari or a real finger. Say so when reporting, and ask the user to try it.

## Adding a check

Suites are in `scripts/suites.mjs`; `scripts/browser.mjs` has the helpers. `deal(turn, code)` starts a fixed round with Ann (`pa`, this device) and Bob (`pb`), where `turn` 0 is Ann's, and runs `code` on the state `s` before it is sent. When fixing a bug, write the check first and see it fail.
