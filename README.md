# Count Cannon

A castle-battle game for practising basic math and logic. Answer a question to load your cannon, then aim and
fire at the other castle. Break the walls, hit the four targets round the tower, and
knock down the enemy cannon.

**Play it now: https://darkspace.github.io/count-cannon/**

| | |
| --- | --- |
| ![The menu: question level, topics, and who to play](screenshots/menu.jpg) | ![A picture question on the chalkboard, with the player's castle behind it](screenshots/question.jpg) |
| Pick your questions and an opponent | Answer to load the cannon |
| ![Looking down the cannon at the enemy castle, with a ring where the ball will land](screenshots/aim.jpg) | ![A cannonball breaking the wall, with a close-up of the target being hit](screenshots/bullseye.jpg) |
| Turn their castle, aim and fire | Break through and hit all four targets |

The same code builds two versions:

| Version | Opponents | What it needs |
| --- | --- | --- |
| Server | Another person online, or the computer | A running Node.js server |
| Standalone | The computer | Any plain web host. The whole game runs in the browser |

## Run it

Needs Node.js 20.19 or newer.

```bash
npm install
```

### Server version

For everyday use, build once and start the server:

```bash
npm run build
```

```bash
npm start
```

Then open http://localhost:3000. While working on the code, `npm run dev` does the same with live reload.

**Playing with someone else:** choose *Invite a friend* and share the four-letter code or the link.
On the same Wi-Fi, the other person opens `http://<your computer's IP address>:3000`. To play over the
internet, run it on any host that allows a long-running Node process and WebSockets. Put HTTPS in front
of it; the game then switches to secure WebSockets by itself.

| Setting | Default | Meaning |
| --- | --- | --- |
| `PORT` | 3000 | Port to listen on |
| `HOST` | 0.0.0.0 | Address to listen on. `127.0.0.1` keeps the game to this computer |
| `MAX_MATCHES` | 25 | Battles allowed at once. About what one recent laptop core can handle |

### Standalone version

```bash
npm run build:standalone
```

This makes `dist-standalone`, a plain website that any web host can serve, in any folder. Browsers will not run it
straight from a file, so to try it on this computer use:

```bash
npm run preview:standalone
```

Then open http://localhost:4173. While working on the code, `npm run dev:standalone` shows this version at
http://localhost:5173, with live reload.

Every push to `main` is tested, and then `.github/workflows/publish.yml` builds the standalone version and puts it online at the address above.

## How it plays

- There are no turns. Each player goes through question → aim → fire at their own pace, and gets the
  next question 4 seconds after firing.
- Each castle stands on a turntable. While aiming, a player can turn the enemy's castle to any angle, with the
  left and right arrows or by dragging sideways, to pick which side to shoot at. It stays there until they turn it
  again. The cannons always point straight ahead: up and down only tilts them. The tower in the middle does not turn, but the four targets round it do, one behind each wall. The tower falls when all four are hit.
  A target must be hit from the front: up to 50 degrees either side counts (`TARGET_CONE` in `shared/castle.ts`),
  and a ball that strikes its side or back does nothing. A target that can be hit gets a glowing ring.
  Hitting one smashes it to pieces, and the player who fired sees the hit again in slow motion from inside
  the wall (`client/src/smash.ts`). The replay is only drawn in the browser; screens under 620 px wide skip it.
  Three seconds after the hit, the whole wall in front of that target falls outwards and crumbles. The corner
  towers stay up. `collapseAfter` in `sim/physics.ts` sets the delay.
- While aiming, a pulsing ring shows where the ball will land (`shared/landing.ts`, drawn by `client/src/sight.ts`): white for
  a plain shot, orange and faster for a power shot. When the next ball changes between
  a plain and a power shot, the cannon tilts by itself to keep pointing at the same spot. The castle stops turning when
  the shot is fired.
- Knocking a flagged cone off the enemy castle earns a free power shot: the player can fire again straight away, with no
  question first, and the ball flies at three times the speed and weighs half as much again. A question that was on
  show comes back afterwards.
  Each cone earns one, and they add up. The cannon glows orange while a power
  shot is loaded, pulsing in time with the ring (`pulse` in `client/src/sight.ts`), and both players can see it. The ball spends itself on
  whatever it strikes first, so one power shot cannot go through a whole wall and hit the target behind it
  (`powerBallSpent` in `sim/physics.ts`).
- Multiple-choice answers can be clicked or picked with the letter keys A, B, C, D (or 1, 2, 3, 4). Touch screens do not show the letters.
- Every question has a Hint button (or the H key). Hints help with the working and never state the answer, and using
  one costs nothing.
- A wrong typed answer gives a hint and a second try. After that, or after a wrong multiple-choice
  answer, the game shows the correct answer. Missed questions come back later in the battle.
- Each player picks a level (Starter, Standard, Challenge) and topics, so a parent and child can have a
  fair battle. Two misses in a row drop the questions a level, and four right in a row bring them back up,
  but never above the level picked. Starter numbers stay under 100, with no carrying or borrowing.
  About four in ten of its questions are easier warm-ups (`WARM_UPS` in `sim/questions.ts`).
- While a question is on show the camera pulls back behind the player's own castle, with the enemy's in the distance, so
  they can watch theirs being turned and hit.
- All the flags stream the same way, as if in a wind, however the castles are turned (`WIND` in `client/src/castles.ts`).
- iPads leave full screen on any swipe down, and a page cannot stop it. So there the full screen button explains how to
  add the game to the Home Screen, where it runs without browser bars and swipes are safe.
- A player's own flags turn see-through as they come between the camera and the enemy's castle (`fadeFlags` in
  `client/src/castles.ts`).
- Battles against the computer can be paused, with the button at the top or the P key. The question is hidden
  until play carries on. The standalone version also pauses by itself when the player switches to another tab or app.
  Battles between two people cannot be paused.
- The results screen shows accuracy by topic and lists the questions worth another look.
- Children never type a name or a message. Names are picked from a built-in list and there is no chat.

## Code

| Folder | Contents |
| --- | --- |
| `shared/` | Castle blueprint, terrain, ballistics and message formats, used by everything else |
| `sim/` | The battle: physics (Rapier), match rules, question bank and computer opponent. It uses nothing from Node.js or the page, so it runs in either version |
| `server/` | Server version: web server, rooms, invite codes and reconnection |
| `local/` | Standalone version: runs the battle in a browser thread of its own |
| `client/` | three.js scene, Web Audio sound, interface |
| `test/` | Tests, a scripted player (`bot.ts`) and a castle tuning tool (`simulate.ts`) |

Each castle is simulated in its own turning frame, where standing walls are at rest (`shared/spin.ts`).
The battle in `sim/` runs the only physics simulation, checks every answer and decides every shot. The page receives
body positions 20 times a second and draws them. The correct answer is not sent until a question is over.
Every model, texture, sound and tune is generated in code; there are no asset files.

**How one codebase makes two versions:** the page talks to the battle through `GameBackend` (`client/src/gameBackend.ts`), with
the same messages in both versions. `WebSocketBackend` carries them to the server and `LocalBackend` to the browser
thread. Everything that differs between the versions is in `client/src/edition.ts` (server) and
`client/src/editionStandalone.ts`: which backend to use, whether the menu offers online play, and some wording. Building
with `--mode standalone` swaps the first for the second (`vite.config.ts`), so neither version contains the other's code.
`npm run typecheck` makes sure that `sim/` and `local/` stay free of Node.js and page features, and `test/backends.test.ts`
plays the same battle through both backends.

**Changing the feel of the castles:** the numbers are in `TUNING` in `sim/physics.ts`. Check a change with
`npm run simulate -- duel 1 0.7`, which reports how many shots it takes to find and hit the targets. `stoneDensity` sets how easily walls break.

**Adding questions:** write a maker in `sim/questions.ts` and add it to `BANK`. Logic puzzles are in `sim/logic.ts` and picture patterns in `sim/pictures.ts`;
their pictures are short codes (`shared/tiles.ts`) that the client draws.

```bash
npm test
```

## License

Free to use, change and share for any noncommercial purpose, including at home and in schools. Selling it or using it
commercially is not allowed. The full terms are in [LICENSE.md](LICENSE.md) (PolyForm Noncommercial 1.0.0).
