// What the browser tests share. Every test has a live server of its own, so that no
// test can see another one's players.
import { expect, test as base } from "@playwright/test";
import { startServer } from "../../server/index.js";

export { expect };

export const test = base.extend({
  times: [{}, { option: true }],
  server: async ({ times }, use) => {
    const server = await startServer({ port: 0, limits: { visits: 1e6, joins: 1e6 }, times: { flush: 100, ...times }, log: () => {} });
    // Puts players on the boards who have already gone home.
    server.fill = async (players) => {
      for (const [i, [name, score]] of players.entries()) {
        const id = `filler-${i}`;
        await server.store.register({ id, token: id, name, nameId: name.toLowerCase() });
        await server.store.openTrip({ id, seed: 1, at: 0 });
        await server.store.begin(id, id, { wide: true, start: -1 });
        await server.store.finish(id, id, { score, planets: 9, catches: 9, grazes: 0, leaps: 0 });
        await server.store.update([{ id, conn: id, state: "finished", run: 0, score, lease: 1e7, fresh: true }]);
      }
    };
    await use(server);
    await server.close();
  },
  baseURL: async ({ server }, use) => use(`http://127.0.0.1:${server.port}`),
  page: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use(page);
    expect(errors).toEqual([]);
  },
});

export const nameField = (page) => page.getByLabel("Your name, for everyone to see");
export const rows = (page) => page.locator("#live li");
export const word = (page) => page.locator("#live-word");
export const count = (page) => page.locator("#live-count");

export async function play(page, name) {
  if (name || !(await nameField(page).inputValue())) await nameField(page).fill(name ?? "Asha");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
}

// Lets a long trip pass quickly. While `globalThis.hurry` is on, the page's frames come
// one after another without being drawn, and each still moves the game on by a sixtieth.
export const hurry = (page) =>
  page.addInitScript(() => {
    const real = globalThis.requestAnimationFrame.bind(globalThis);
    const waiting = [];
    const { port1, port2 } = new MessageChannel();
    let ahead = 0; // how far the page's time has run past the clock
    port1.onmessage = () => {
      ahead += 1000 / 60;
      const now = performance.now() + ahead;
      const { view } = globalThis.orrery;
      view.draw = () => {};
      for (const act of waiting.splice(0)) act(now);
      delete view.draw;
    };
    globalThis.requestAnimationFrame = (act) => {
      if (!globalThis.hurry) return real((now) => act(now + ahead));
      if (waiting.push(act) === 1) port2.postMessage(0);
      return 0;
    };
  });

// Plays with the real space key until `score`, by watching where the comet aims.
export const playTo = (page, score) =>
  page.evaluate(async (score) => {
    const { aim } = await import("/src/engine.js");
    await new Promise((done) => {
      const look = () => {
        const { game } = globalThis.orrery;
        if (game.score >= score || game.phase === "lost") return done();
        if (game.phase === "orbit" && game.swept > 1 && aim(game) < 0.5) {
          dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
        }
        requestAnimationFrame(look);
      };
      look();
    });
  }, score);

export const loseComet = (page) =>
  page.evaluate(async () => {
    const { aim } = await import("/src/engine.js");
    await new Promise((done) => {
      const look = () => {
        const { game } = globalThis.orrery;
        if (game.phase === "lost") return done();
        if (game.planets.slice(game.at + 1).every((p) => aim(game, p) > 3)) {
          dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
        }
        requestAnimationFrame(look);
      };
      look();
    });
  });

export const flyOnce = async (page, score = 2) => {
  await playTo(page, score);
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
};

// The page as a plain web server would give it, with no live server behind it.
export const alone = (page) =>
  page.route("/", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace(/<meta name="live"[^>]*>/, "") });
  });
