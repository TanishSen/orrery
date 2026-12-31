import { replay } from "../../src/replay.js";
import { expect, hurry, loseComet, nameField, play, playTo, test } from "./players.js";

test("the demo keeps flying behind the title", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Orrery" })).toBeVisible();
  // Counted in the game's own time, since a slow machine draws fewer frames.
  await page.waitForFunction(() => globalThis.orrery.game.time > 9);
  expect(await page.evaluate(() => globalThis.orrery.game.at)).toBeGreaterThan(1);
});

test("the planets stay clear of the title on a short phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto("/");
  await page.waitForFunction(() => globalThis.orrery?.view.s); // drawn once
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
  await play(page);
  await playTo(page, 3);
  await expect(page.locator("#score")).toHaveText(/^[3-9]$/);

  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await expect(page.locator("#best")).toHaveText("Your best yet.");
  await expect(page.locator("#say")).toContainText("Your best yet.");

  await page.getByRole("button", { name: "Fly again" }).click();
  await expect(page.locator("#score")).toHaveText("0");
  await loseComet(page);
  await expect(page.locator("#fact")).toHaveText("Let go when the dotted line turns gold.");
});

test("the best score is still there after a reload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("orrery.best", "12"));
  await page.goto("/");
  await play(page);
  await playTo(page, 2);
  await loseComet(page);
  await expect(page.locator("#best")).toHaveText("Your best is 12.");
});

test("escape pauses, and nothing moves until you carry on", async ({ page }) => {
  await page.goto("/");
  await play(page);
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
  await nameField(page).fill("Asha");
  await sound.click();
  await expect(sound).toHaveText("Sound on");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "title");

  // Space still belongs to the game after the click.
  await page.keyboard.press("Space");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  await expect(sound).toHaveText("Sound on");
});

test("the logo moves, and stands still for people who ask for less motion", async ({ page }) => {
  const shown = () => page.locator(".logo img").evaluate((img) => img.complete && img.naturalWidth > 0 && img.currentSrc.split("/").pop());
  await page.goto("/");
  await expect.poll(shown).toBe("logo.avif");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect.poll(shown).toBe("logo.webp");
});

test("the title holds still for people who ask for less motion, and play still works", async ({ page }) => {
  const state = () => page.evaluate(() => [globalThis.orrery.game.time, globalThis.orrery.view.still]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForTimeout(500);
  expect(await state()).toEqual([0, true]);
  await play(page);
  await playTo(page, 1);
  await expect(page.locator("#score")).toHaveText(/^[12]$/);
});

test("a pause just after losing the comet holds the score back", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await loseComet(page);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1000);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  await page.getByRole("button", { name: "Carry on" }).click();
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
});

test("the demo does not pile up planets it has left behind", async ({ page }) => {
  test.slow(); // twenty seconds of the game, and Safari's engine takes a minute over it in CI
  await page.goto("/");
  await page.waitForFunction(() => globalThis.orrery.game.at >= 5);
  await page.waitForTimeout(100);
  const kept = await page.evaluate(() => globalThis.orrery.view.dress.filter((d) => d.sphere).length);
  expect(kept).toBeLessThanOrEqual(6);
});

test("the planets make a figure at the end, and the comet runs round it", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await playTo(page, 4);
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await page.waitForFunction(() => globalThis.orrery.view.figure?.run > 0.2);

  const { name, there, planets } = await page.evaluate(() => {
    const { game, view } = globalThis.orrery;
    const { first, points, name } = view.figure;
    return { name, there: points.map((_, k) => view.spot(game, first + k).there), planets: game.at - game.from + 1 };
  });
  expect(there).toEqual(Array(planets).fill(1));
  // Every one of them keeps turning, not only the last few.
  const turning = () => page.evaluate(() => globalThis.orrery.view.dress.filter((d) => d.small && d.sphere.image).length);
  await expect.poll(turning).toBe(planets);
  await expect(page.locator("#say")).toContainText(`Your planets made the ${name}.`);
  await expect(page.locator("#reading")).not.toBeEmpty();
});

test("the longest trips make the Galaxy, out of their last 60 planets", async ({ page }) => {
  await hurry(page);
  await page.goto("/");
  await play(page);
  await page.evaluate(() => (globalThis.hurry = true));
  await playTo(page, 63);
  await page.evaluate(() => (globalThis.hurry = false));
  await loseComet(page);
  await expect(page.locator("#say")).toContainText("Your planets made the Galaxy.");
  await page.waitForFunction(() => globalThis.orrery.view.figure?.run > 0.05);
  const { first, last, places } = await page.evaluate(() => {
    const { game, view } = globalThis.orrery;
    const { first, points } = view.figure;
    const places = points.map((_, k) => view.spot(game, first + k)).map(({ x, y, there }) => ({ x, y, there }));
    return { first, last: game.at, places };
  });
  expect(places).toHaveLength(60);
  expect(first).toBe(last - 59);
  expect(places.every(({ there }) => there === 1)).toBe(true);
});

const feel = (page) => page.addInitScript(() => {
  globalThis.felt = [];
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern) => felt.push(pattern) });
});

test.describe("on a phone that can vibrate", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } });

  test("every planet that catches the comet is felt, unless they turn it off", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "only Chrome can pretend to be a phone here");
    await feel(page);
    await page.goto("/");
    // The demo behind the title is not theirs to feel.
    await page.waitForFunction(() => globalThis.orrery.game.at > 0);
    expect(await page.evaluate(() => felt)).toEqual([]);

    await play(page);
    // The comet can still be on its way to its first planet, which is felt but not counted.
    await page.waitForFunction(() => globalThis.orrery.game.phase === "orbit");
    const count = () => page.evaluate(() => [felt.length, globalThis.orrery.game.catches]);
    const [early, before] = await count();
    await playTo(page, 3);
    const [times, catches] = await count();
    expect(times - early).toBe(catches - before);
    await loseComet(page);
    expect(await page.evaluate(() => felt.length)).toBe(times);

    await page.goto("/");
    await page.getByRole("button", { name: "Vibration on" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Vibration off" })).toBeVisible();
    await play(page);
    await playTo(page, 2);
    expect(await page.evaluate(() => felt)).toEqual([]);
  });
});

test("a computer has no switch for vibration", async ({ page, isMobile }) => {
  test.skip(isMobile, "this is about computers");
  await feel(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Privacy" })).toBeVisible();
  await expect(page.locator("#buzz")).toBeHidden();
});

// The page runs in Chrome or Safari and the check runs in Node, as it does on the
// scoreboard's server.
test("the run it writes down can be flown again elsewhere", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(700);
  await play(page);
  await playTo(page, 6);
  await loseComet(page);
  const { run, score } = await page.evaluate(() => ({ run: globalThis.orrery.run, score: globalThis.orrery.game.score }));
  expect(replay(run)?.score).toBe(score);
});

test("the sky changes with the score, brings new planets, and is blue again for the next trip", async ({ page }) => {
  const sky = () =>
    page.evaluate(() => {
      const { view } = globalThis.orrery;
      return { sky: view.sky, up: view.dawn === 1, stones: view.dress.map((d) => d.stone), painted: Object.keys(view.painted) };
    });
  const chrome = () => page.locator('meta[name="theme-color"]').getAttribute("content");
  await page.goto("/");
  await play(page);
  await playTo(page, 1);
  expect(await sky()).toMatchObject({ sky: 0, up: true });
  const blue = await chrome();

  await page.evaluate(() => (globalThis.orrery.game.score = 7)); // nearly there
  await playTo(page, 10);
  await expect.poll(async () => (await sky()).sky).toBe(1);
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  // The sky they reached stays up while they look at their figure.
  await expect.poll(sky).toMatchObject({ sky: 1, up: true, painted: ["1"] });
  expect((await sky()).stones).toEqual(expect.arrayContaining([9, 10])); // agate and larimar
  expect(await chrome()).not.toBe(blue);

  await page.getByRole("button", { name: "Fly again" }).click();
  await expect.poll(sky).toMatchObject({ sky: 0, up: true, painted: ["0"] });
  expect(await chrome()).toBe(blue);
});

test("the sky is never stretched, even when the window gives the wrong height", async ({ page }) => {
  // As Safari does on a phone, when its toolbar changes after the page has loaded.
  await page.addInitScript(() => Object.defineProperty(window, "innerHeight", { get: () => 900 }));
  await page.goto("/");
  const stretch = () => page.locator("#sky").evaluate((c) => Math.abs(c.width / c.clientWidth - c.height / c.clientHeight));
  for (const [width, height] of [[760, 292], [390, 660]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(stretch).toBeLessThan(0.01);
    await expect.poll(() => page.evaluate(() => globalThis.orrery.view.height)).toBe(height);
  }
});

const clashes = (page, ids) =>
  page.evaluate((ids) => {
    const boxes = ids.map((id) => [id, document.querySelector(id).getBoundingClientRect()]).filter(([, box]) => box.width);
    const outside = boxes.filter(([, b]) => b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth).map(([id]) => `${id} is cut off`);
    const over = boxes.flatMap(([a, p], i) =>
      boxes.slice(i + 1).filter(([, q]) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1).map(([b]) => `${a} covers ${b}`),
    );
    return [...outside, ...over];
  }, ids);
// A page follows a new size with its next frame, which can take a slow machine a while.
const settled = (page, ids, where) => expect.soft.poll(() => clashes(page, ids), { message: where }).toEqual([]);
const SIZES = [[760, 292], [667, 375], [932, 430], [1100, 560], [1024, 600], [1280, 600], [1280, 720], [1440, 900], [390, 660], [320, 568], [768, 1024]];
const LONG = "Maximilian Longs";

test("nothing on the home screen covers anything else", async ({ page, server }) => {
  await server.fill([[LONG, 118], ...Array.from({ length: 9 }, (_, i) => [`${LONG.slice(0, 14)} ${i}`, 90 - i])]);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator("#leader")).toHaveText(`${LONG} 118`);
    await expect(page.locator("#live-word")).toHaveText("Live");
    await page.evaluate(() => document.fonts.ready);
    const ids = ["#live", "#top", "#sound", "#board", "footer a:first-child", "footer a:nth-child(2)", "#about", "#buzz", "h1", ".logo img", ".title > p:not(.small)", ".title > .small", "#entry"];
    expect.soft(await clashes(page, ids), `${width}x${height}`).toEqual([]);
  }
});

test("nothing covers the score, the sound or the end of a trip", async ({ page, server }) => {
  await server.fill(Array.from({ length: 7 }, (_, i) => [`${LONG.slice(0, 14)} ${i}`, 90 - i]));
  await page.goto("/");
  await play(page);
  for (const [i, [width, height]] of SIZES.entries()) {
    // On to another planet now and then, or the trip ends while we are looking.
    if (i % 3 === 0) await playTo(page, 1 + (await page.evaluate(() => globalThis.orrery.game.score)));
    await page.evaluate(() => (document.getElementById("score").textContent = "118"));
    await page.setViewportSize({ width, height });
    await settled(page, ["#live", "#score", "#sound"], `playing at ${width}x${height}`);
    await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  }
  await loseComet(page);
  // Without a graphics card a large window is drawn about once a second.
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible({ timeout: 40000 });
  await expect(page.locator("#place")).toHaveText("You are 8th today and 8th of all time.");
  // The longest line there is.
  await page.evaluate(() => (document.getElementById("reading").textContent = "You move while others are still looking."));
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await settled(page, ["#live", "#sound", "#final", "#reading", "#fact", "#place", "#again", "#home"], `over at ${width}x${height}`);
  }
});

test("all ten players can be seen, whatever the size of the window", async ({ page, server }) => {
  await server.fill(Array.from({ length: 10 }, (_, i) => [`Player ${i}`, 30 - i]));
  for (const [width, height] of [[1280, 600], [1280, 720], [1440, 900], [1280, 560], [390, 660]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator("#leader")).toHaveText("Player 0 30");
    const button = page.locator("#top");
    if (await button.isVisible()) await button.click();
    const rows = page.locator("[data-board] li:visible");
    await expect(rows).toHaveCount(10);
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
  }
});

test("a trip too long to fly again still ends properly", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await playTo(page, 2);
  await page.evaluate(() => (globalThis.orrery.run.releases = Array(4000).fill(1)));
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await expect(page.locator("#fact")).toContainText("You caught");
});
