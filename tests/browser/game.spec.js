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

test("the planets stay clear of the title on a short phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/");
  await page.waitForTimeout(800);
  const [label, words] = await page.evaluate(() => {
    const { game, view } = globalThis.orrery;
    const planet = game.planets[game.at];
    return [(planet.y + planet.ring + 52 - view.top) * view.s, document.querySelector("h1").getBoundingClientRect().top];
  });
  expect(label).toBeLessThan(words);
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

  // Space still belongs to the game after the click.
  await page.keyboard.press("Space");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  await expect(sound).toHaveText("Sound on");
});

test("the title holds still for people who ask for less motion, and play still works", async ({ page }) => {
  const state = () => page.evaluate(() => [globalThis.orrery.game.time, globalThis.orrery.view.still]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForTimeout(500);
  expect(await state()).toEqual([0, true]);
  await page.getByRole("button", { name: "Play" }).click();
  await playTo(page, 1);
  await expect(page.locator("#score")).toHaveText(/^[12]$/);
});

test("a pause just after losing the comet holds the score back", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play" }).click();
  await loseComet(page);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1000);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
});

test("the demo does not pile up planets it has left behind", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => globalThis.orrery.game.at >= 5);
  await page.waitForTimeout(100);
  const kept = await page.evaluate(() => globalThis.orrery.view.dress.filter((d) => d.sphere).length);
  expect(kept).toBeLessThanOrEqual(6);
});
