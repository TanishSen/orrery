<a href="https://www.tanishsen.com/orrery"><img src="assets/preview.svg" alt="Orrery. A comet flies from planet to planet without stopping. Click to play." width="100%" /></a>

[![CI](https://github.com/TanishSen/orrery/actions/workflows/ci.yml/badge.svg)](https://github.com/TanishSen/orrery/actions/workflows/ci.yml)

Orrery is a one-tap game about a comet and the planets that catch it. It is named after the brass machines that show how the planets move.

**[Play it in your browser](https://www.tanishsen.com/orrery)**, on a phone or a computer. There is nothing to install.

## How to play

- **Let go.** Tap, click or press space, and the comet flies off in a straight line.
- **Get caught.** If the next planet is in the way, its gravity takes the comet in. Each planet is worth a point.
- **Don't wait.** A ring lasts three turns. Its marks wear down as the comet passes, and then it lets go for you.
- **Cut it fine.** Catching the very edge of a ring, or leaping past a planet, is worth more.

Rings shrink, the comet speeds up, and after a while the planets start to move.

When you miss, the planets you reached or leapt past leave the chart and make a figure. There are 16 of them, from the Spark to the Orrery, and which one you get depends on how far you went. A line beside it says something about how you flew, taken from the trip itself.

Add your name on the title screen and your best score goes on the top players board.

## How it works

It is plain JavaScript on a canvas, with no framework and no build step.

| File | What it does |
|---|---|
| [`src/engine.js`](src/engine.js) | The rules. It runs at a fixed 120 steps a second and never touches the page, so the same seed always gives the same game. |
| [`src/stones.js`](src/stones.js) | Makes nine polished stones, such as malachite and lapis lazuli, out of layered noise. No planet is an image file. |
| [`src/sphere.js`](src/sphere.js) | Wraps a stone round a sphere, lights it and turns it, one pixel at a time. |
| [`src/view.js`](src/view.js) | Draws the chart and moves the camera. |
| [`src/figures.js`](src/figures.js) | Knows where each planet goes at the end, for any number of planets. |
| [`src/replay.js`](src/replay.js) | Flies a finished game again from the moments you let go. |
| [`src/board.js`](src/board.js) | Shows the top players. |
| [`src/sound.js`](src/sound.js) | Makes the chimes. Sound is off until you turn it on. |

- **It can always be won.** A test plays 50 games up to planet 80 and checks that every planet can be reached.
- **It respects your settings.** If your device asks for less motion, the planets and sky stop turning and the demo behind the title holds still.
- **Scores have to be flown.** The game sends the moments you let go, not a score. The server flies the same game again and works the score out for itself, so nobody can type one in.
- **It keeps to itself.** There are no trackers and no accounts. If you add a name, that name, your best score and its figure are shown to everyone. If you don't, everything stays on your device.

## Run it

You need Python 3 to serve the files, and Node 24 for the tests.

```sh
npm start              # http://localhost:4173, with the board kept on your device
npm ci
npm test               # the rules and the stones
npx playwright install chromium
npm run test:browser   # a real browser plays the game
npm run preview        # redraws the moving picture above
```

The shared board is a small route on [my site](https://github.com/TanishSen/TanishSen-portfolio), which is also where the game is served from. A page tells the game where its board is with `<meta name="scores" content="/address">`.

The lettering is [Cormorant](https://github.com/CatharsisFonts/Cormorant) and [Jost](https://github.com/indestructible-type/Jost), both under the SIL Open Font License.
