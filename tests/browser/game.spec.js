import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

// Plays with the real space key until `score`, by watching where the comet aims.
const playTo = (page, score) =>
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

const loseComet = (page) =>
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

test("the demo keeps flying behind the title", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Orrery" })).toBeVisible();
  // Counted in the game's own time, since a slow machine draws fewer frames.
  await page.waitForFunction(() => globalThis.orrery.game.time > 9, null, { timeout: 50000 });
  expect(await page.evaluate(() => globalThis.orrery.game.at)).toBeGreaterThan(1);
});

test("play, score, lose, and play again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play" }).click();
  await playTo(page, 3);
  await expect(page.locator("#score")).toHaveText(/^[3-9]$/);

  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await expect(page.locator("#verdict")).toHaveText("Your best yet");
  await expect(page.getByRole("status")).toContainText("Your best yet");

  await page.getByRole("button", { name: "Fly again" }).click();
  await expect(page.locator("#score")).toHaveText("0");
  await loseComet(page);
  await expect(page.locator("#verdict")).toHaveText("Let go when the dotted line turns gold.");
});

test("the best score is still there after a reload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orrery.best", "12"));
  await page.goto("/");
  await page.getByRole("button", { name: "Play" }).click();
  await playTo(page, 2);
  await loseComet(page);
  await expect(page.locator("#verdict")).toHaveText("Best 12");
});

test("escape pauses, and nothing moves until you carry on", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play" }).click();
  await page.keyboard.press("Escape");
  const time = () => page.evaluate(() => globalThis.orrery.game.time);
  const before = await time();
  await page.waitForTimeout(300);
  expect(await time()).toBe(before);
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect.poll(time).toBeGreaterThan(before);
});

test("sound is off until asked for", async ({ page }) => {
  await page.goto("/");
  const sound = page.locator("#sound");
  await expect(sound).toHaveAttribute("aria-pressed", "false");
  await sound.click();
  await expect(sound).toHaveText("Sound on");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "title");
});

test("the title stays calm for people who ask for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => [globalThis.orrery.game.at, globalThis.orrery.view.still])).toEqual([0, true]);
});
