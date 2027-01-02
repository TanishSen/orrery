// Life stars on the page: the question after a miss, and the planet that brings one.
import { startServer } from "../../server/index.js";
import { expect, loseComet, play, playTo, test as base } from "./players.js";

const test = base.extend({
  server: async ({}, use) => {
    const server = await startServer({ port: 0, scoresOnly: true, limits: { visits: 1e6, joins: 1e6 }, log: () => {} });
    await use(server);
    await server.close();
  },
});
const mode = (page) => page.locator("html");
const id = (server) => server.store.board().then((all) => all[0]?.id);

// Gives a player who has flown once a star, as an earlier trip would have.
async function withStar(page, server) {
  await page.goto("/");
  await play(page, "Asha");
  await playTo(page, 1);
  await loseComet(page);
  await expect(mode(page)).toHaveAttribute("data-mode", "over"); // no star, no question
  await expect(page.locator("#ask")).toBeHidden();
  await expect.poll(() => id(server)).toBeTruthy();
  await server.store.land("gift", await id(server), { score: 0, planets: 0, stars: 1 });
  await page.reload();
  await expect(page.locator("#tip")).toHaveText("You have 1 life star.");
  await play(page);
  await expect(page.locator("#stars")).toHaveText("★ 1");
  await playTo(page, 2);
  await loseComet(page);
  await expect(page.locator("#ask")).toBeVisible();
  await expect(page.locator("#ask-stars")).toContainText("You have 1 life star.");
}

test("a life star carries a lost comet on with its score, once", async ({ page, server }) => {
  await withStar(page, server);
  const before = await page.evaluate(() => globalThis.orrery.game.score);
  await page.getByRole("button", { name: "Use a life star" }).click();
  await expect(page.locator("#ask")).toBeHidden();
  await expect(mode(page)).toHaveAttribute("data-mode", "play");
  await expect(page.locator("#stars")).toBeHidden();
  expect(await page.evaluate(() => globalThis.orrery.game.score)).toBe(before);
  await playTo(page, before + 2);
  const after = await page.evaluate(() => globalThis.orrery.game.score);
  expect(after).toBeGreaterThan(before);
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await expect(page.locator("#place")).toHaveText("You are 1st of all time.");
  expect((await server.store.board())[0].score).toBe(after);
  expect(await server.store.stars(await id(server))).toBe(0);
});

test("saying no ends the trip and keeps the star", async ({ page, server }) => {
  await withStar(page, server);
  const score = await page.evaluate(() => globalThis.orrery.game.score);
  await page.getByRole("button", { name: "End the trip" }).click();
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await expect(page.locator("#place")).toContainText("You have 1 life star.");
  await expect.poll(async () => (await server.store.board())[0].score).toBe(score);
  expect(await server.store.stars(await id(server))).toBe(1);
});

test("without an answer the trip ends by itself", async ({ page, server }) => {
  await withStar(page, server);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#ask")).toBeHidden();
  expect(await server.store.stars(await id(server))).toBe(1);
});
