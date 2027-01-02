<a href="https://www.tanishsen.com/orrery"><img src="assets/preview.svg" alt="Orrery. A comet flies from planet to planet without stopping. Click to play." width="100%" /></a>

[![CI](https://github.com/TanishSen/orrery/actions/workflows/ci.yml/badge.svg)](https://github.com/TanishSen/orrery/actions/workflows/ci.yml)

Orrery is a one-tap game about a comet and the planets that catch it. It is named after the brass machines that show how the planets move.

**[Play it in your browser](https://www.tanishsen.com/orrery)**, on a phone or a computer. There is nothing to install.

## How to play

- **Let go.** Tap, click or press space, and the comet flies off. The planets pull at it by Newton's law of gravity, very slightly, so its path bends a little.
- **Get caught.** If the next planet is in the way, its gravity takes the comet in. Each planet is worth a point.
- **Don't wait.** A ring lasts three turns. Its marks wear down as the comet passes, and then it lets go for you.
- **Cut it fine.** Catching the very edge of a ring, or leaping past a planet, is worth more.

Rings shrink, the comet speeds up, and after a while the planets start to move. On an Android phone you feel each catch, and a switch at the bottom of the title screen turns that off.

The sky changes as you score. It is blue at first, violet from 10, purple from 15, red from 20, pink from 25 and dark from 40. Each new sky brings two new kinds of planet.

When you miss, the planets you reached or leapt past leave the chart and make a figure. There are 29 of them, from the Spark to the Galaxy at 60 planets, and which one you get depends on how far you went. A line beside it says something about how you flew, taken from the trip itself.

A trip also earns life stars: the first at a score between 26 and 34, different every time, then at 60, at 90 and every 30 after that. The planet that brings the next one glows gold. When the comet is lost, one star lets you carry on from your last planet, once in each trip. Stars you don't use are kept for later trips.

Pick a name on the title screen and you are in. To go on as the same player on another device, set a 6-digit PIN in your profile and sign in there with your name and PIN. The PIN is kept as a salted scrypt hash, and ten wrong ones in a day shut the door until the next. A small panel of glass at the top shows who is playing right now and the five best players of the day, and it moves as they fly. The board on the title screen keeps the ten best of all time.

## How it works

It is plain JavaScript on a canvas, with no framework and no build step.

| File | What it does |
|---|---|
| [`src/engine.js`](src/engine.js) | The rules. It runs at a fixed 120 steps a second and never touches the page, so the same seed always gives the same game. |
| [`src/stones.js`](src/stones.js) | Makes 19 polished stones, such as malachite, agate and opal, out of layered noise. No planet is an image file. |
| [`src/skies.js`](src/skies.js) | The six skies, the score each one begins at, and the stones that belong to it. |
| [`src/sphere.js`](src/sphere.js) | Wraps a stone round a sphere, lights it and turns it, one pixel at a time. |
| [`src/view.js`](src/view.js) | Draws the chart and moves the camera. |
| [`src/figures.js`](src/figures.js) | Knows where each planet goes at the end, for any number of planets. |
| [`src/stars.js`](src/stars.js) | When a trip earns a life star. |
| [`src/pins.js`](src/pins.js), [`server/pins.js`](server/pins.js) | Which PINs will do, and how they are kept. |
| [`src/replay.js`](src/replay.js) | Flies a finished game again from the moments you let go. |
| [`src/maths.js`](src/maths.js) | Sines and roots that come out the same in every browser and on the server. |
| [`src/live.js`](src/live.js) | The line to the live server, and what to do when it drops. |
| [`src/panel.js`](src/panel.js) | The panel of glass: today's best, as it happens. |
| [`src/board.js`](src/board.js) | Shows the best players of all time. |
| [`src/sound.js`](src/sound.js) | Makes the chimes. Sound is off until you turn it on. |
| [`src/buzz.js`](src/buzz.js) | A short vibration for each catch, on phones that let a page ask for one. |
| [`server/live.js`](server/live.js) | Who is here, what they are flying, and who is ahead. |
| [`server/redis.js`](server/redis.js) | Keeps it all in Redis, so many servers show one game. [`server/memory.js`](server/memory.js) does the same for one server. |
| [`server/tickets.js`](server/tickets.js) | Signs the ticket of each game, and knows its own again. |
| [`server/versions.js`](server/versions.js) | Which rules of flight the server can check trips by. |
| [`server/index.js`](server/index.js) | Serves the game and live play together. |

- **It can always be won.** A test plays 50 games up to planet 80 and checks that every planet can be reached.
- **It respects your settings.** If your device asks for less motion, the planets and sky stop turning and the demo behind the title holds still.
- **Scores have to be flown.** The server picks the seed of every game, and each one can be used once. The browser never sends a score, only the moments you let go. The server flies the same game as you play and works the score out for itself, no faster than the comet can go.
- **Live means live.** The panel says Live, Reconnecting, Paused, Offline or Demo, and only counts people the server can hear. A tab left open is idle after a minute. After ten it hangs up and says Paused, until somebody touches it or moves the mouse.
- **It never gets in the way.** The game doesn't wait for the server. If the line drops, you fly on, and the trip still counts when the line is back. The glass clears when the comet passes under it.
- **It keeps to itself.** There are no trackers, no passwords and no email addresses. See below.

## Live play

Browsers hold one WebSocket each. Servers share what they know through Redis: a sorted set for each board, and one channel that tells every server when something changes. Changes are gathered for 0.3 seconds, so a server never sends more than about three updates a second, however many people play.

```
browser ── moments you let go ──▶ server ── flies the game again ──▶ Redis
browser ◀── today's best, who is here ── every server ◀── one channel ──┘
```

| A player is | when |
|---|---|
| joined | they have a name and haven't played yet |
| playing | a game is going and they have let go in the last 30 seconds |
| finished | their last game has ended and its figure is up |
| active | they are back on the title screen after a game |
| idle | nothing was touched for a minute |
| disconnected | the line dropped. Their place is kept for 45 seconds |

**Ranks.** The panel ranks each player's best score of the day (UTC), counting the trip they are on. The title screen ranks the best of all time, and the server can list everybody who ever scored, fifty at a time. A tie goes to whoever got there first.

**What is kept.** A random id, the name, the best score, and totals of trips, catches, grazes and leaps, for a year after the last visit. The browser holds a random secret, so a player is still themselves after a reload, and the server only keeps its hash. An address is hashed with a salt that changes every day, used to slow down floods, and dropped within ten minutes. Nobody else ever sees it. The Privacy button on the title screen says all this, and can forget a player at once. [`privacy.html`](privacy.html), [`support.html`](support.html) and [`delete.html`](delete.html) are the same for people who come without the game.

**What it can't stop.** A program that plays the game well, in real time, looks like a person who plays well.

**Scores only.** Live play asks a lot of the database: every change is dozens of commands. With `SCORES_ONLY=1` (or `together: false` and [`server/sparing.js`](server/sparing.js)) the panel is gone, and so is the line between trips: a page connects for a second or two to begin, to hand in a trip or to read the list, and hangs up again. Each game has a ticket that the server has signed, good for a day and for one trip, so any server can take it. The server still flies every trip again. A trip that ends without a connection waits in the browser. While nobody is connected, the page asks `/board` for the top players once a minute.

**New rules, old pages.** The server can check trips by the rules of an earlier version too. Run `npm run keep-rules` before the rules of flight change. A page or app with rules the server doesn't know is told so, and keeps its scores on the device.

The keys in Redis are listed at the top of [`server/redis.js`](server/redis.js). They make themselves, so there is nothing to migrate.

## Run it

You need Node 22 or later.

```sh
npm ci
npm start              # http://localhost:4173, with players kept in memory
npm run demo           # the same with pretend players, and labelled as a demo
npm test               # the rules, the stones and the live server
npx playwright install chromium
npm run test:browser   # real browsers play against each other
npm run crowd -- 100 40   # 100 players made of code, for 40 seconds
npm run visits -- 500 45  # the same where they hang up between trips, and what each trip costs
npm run preview        # redraws the moving picture above
```

| Setting | What it does |
|---|---|
| `REDIS_URL` | Keeps players in this Redis. With it set, `npm test` checks Redis too, and `npm run crowd` uses two servers. |
| `SCORES_ONLY` | `1` for the board alone, without live play. |
| `PORT`, `HOST` | Where to listen. `4173` on this machine only, unless you say otherwise. |
| `ORIGINS` | Other sites whose pages may connect, with commas between. |
| `TRUST_PROXY` | `1` behind a proxy that sets `X-Forwarded-For`. |

Players can report a name. Nothing happens by itself: this shows the reports, and lets a name stay or takes it off the boards for good, so that nobody can use it again.

```sh
REDIS_URL=... npm run reports
REDIS_URL=... npm run reports -- fine "The name"
REDIS_URL=... npm run remove-name -- "The name"
```

The game is served from [my site](https://github.com/TanishSen/TanishSen-portfolio), which runs `server/live.js` in a Vercel function. A page tells the game where live play is with `<meta name="live" content="/address">`. Without that line the game says it is offline and keeps scores on the device.

The lettering is [Cormorant](https://github.com/CatharsisFonts/Cormorant) and [Jost](https://github.com/indestructible-type/Jost), both under the SIL Open Font License.
