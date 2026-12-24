import { expect, test } from "@playwright/test";
import { replay } from "../../src/replay.js";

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
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Orrery" })).toBeVisible();
  // Counted in the game's own time, since a slow machine draws fewer frames.
  await page.waitForFunction(() => globalThis.orrery.game.time > 9);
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
  await page.getByRole("button", { name: "Play", exact: true }).click();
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
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await playTo(page, 2);
  await loseComet(page);
  await expect(page.locator("#best")).toHaveText("Your best is 12.");
});

test("escape pauses, and nothing moves until you carry on", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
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
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await playTo(page, 1);
  await expect(page.locator("#score")).toHaveText(/^[12]$/);
});

test("a pause just after losing the comet holds the score back", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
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

test("the planets make a figure at the end, and the comet runs round it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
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

// The page runs in Chrome or Safari and the check runs in Node, as it does on the
// scoreboard's server.
test("the run it writes down can be flown again elsewhere", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await playTo(page, 6);
  await loseComet(page);
  const { run, score } = await page.evaluate(() => ({ run: globalThis.orrery.run, score: globalThis.orrery.game.score }));
  expect(replay(run)?.score).toBe(score);
});

const flyOnce = async (page, score = 2) => {
  await playTo(page, score);
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
};

test("a name is asked for once, and its scores go on the board", async ({ page }) => {
  await page.goto("/");
  const field = page.getByLabel("Your name, for the top players");
  await field.fill("  Asha   Rao ");
  await field.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("Asha Rao is number 1 on this device.");
  await expect(page.locator("#join")).toBeHidden();

  await page.locator("#home").click();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "title");
  await expect(field).toHaveValue("Asha Rao");
  await expect(page.locator("[data-board] li:visible")).toContainText("Asha Rao");

  await page.reload();
  await expect(field).toHaveValue("Asha Rao");
});

test("a name that won't do is explained, and typing it doesn't start the game", async ({ page }) => {
  await page.goto("/");
  const field = page.getByLabel("Your name, for the top players");
  await field.pressSequentially("a b");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "title");
  await field.fill("<b>");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#name-problem")).toHaveText("Use letters, numbers and spaces.");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "title");
  await field.fill("");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
});

// Serves the page with a scoreboard address in it, answered by `answer`.
const shareBoard = async (page, answer) => {
  await page.route("/", async (route) => {
    const page = await route.fetch();
    const html = await page.text();
    await route.fulfill({ response: page, body: html.replace("</head>", '<meta name="scores" content="/scores"></head>') });
  });
  await page.route("/scores*", (route) => answer(route, route.request().method() === "POST" && route.request().postDataJSON()));
};
const others = [{ name: "Ravi", score: 31, planets: 22 }];
const nameField = (page) => page.getByLabel("Your name, for the top players");

test("the shared board shows everybody, and a taken name can be changed", async ({ page }) => {
  const sent = [];
  await shareBoard(page, async (route, body) => {
    if (!body) return route.fulfill({ json: { players: others } });
    sent.push(body);
    if (body.name === "Ravi") return route.fulfill({ status: 409, json: { error: "Somebody else has that name." } });
    const { score, planets } = replay(body.run);
    await route.fulfill({ json: { players: [...others, { name: body.name, score, planets }], you: { name: body.name, score, rank: 2 } } });
  });

  await page.goto("/");
  await expect(page.locator("#leader")).toHaveText("Ravi 31");
  await nameField(page).fill("Ravi");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await flyOnce(page);
  await expect(page.locator("#late-problem")).toHaveText("Somebody else has that name.");

  await page.getByLabel("Add your name to the top players").fill("Meera");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator("#place")).toHaveText("Meera is number 2 of all players.");
  await expect(page.locator("#join")).toBeHidden();
  expect(sent.map((s) => s.name)).toEqual(["Ravi", "Meera"]);
  const here = await page.evaluate(() => JSON.parse(localStorage.getItem("orrery.board")).map((p) => p.name));
  expect(here).toEqual(["Meera"]);
  expect(sent[1].run).toEqual(sent[0].run);
  expect(sent[0].key).toMatch(/^[0-9a-f]{32}$/);
});

test("a score that can't be sent is kept on the device", async ({ page }) => {
  await shareBoard(page, (route, body) => (body ? route.abort() : route.fulfill({ json: { players: others } })));
  await page.goto("/");
  await expect(page.locator("#leader")).toHaveText("Ravi 31");
  await nameField(page).fill("Meera");
  await nameField(page).press("Enter");
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("Meera is number 1 on this device.");
});

test("with storage switched off, scores last for the visit", async ({ page }) => {
  await page.addInitScript(() => (Storage.prototype.setItem = () => { throw new Error("full"); }));
  await page.goto("/");
  await nameField(page).fill("Meera");
  await nameField(page).press("Enter");
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("Meera is number 1 on this device.");
  await page.locator("#home").click();
  await expect(page.locator("[data-board] li:visible")).toContainText("Meera");
});

test("a slow answer doesn't undo a newer one, and a trip is only sent once", async ({ page }) => {
  let answerFirst;
  const sent = [];
  await shareBoard(page, async (route, body) => {
    if (!body) return (answerFirst ??= () => route.fulfill({ json: { players: others } }));
    sent.push(body);
    await new Promise((done) => setTimeout(done, 400));
    await route.fulfill({ json: { players: [{ name: body.name, score: 40, planets: 25 }], you: null } });
  });
  // Storage that forgets everything, as in some private windows.
  await page.addInitScript(() => (Storage.prototype.setItem = () => { throw new Error("full"); }));
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await flyOnce(page);
  const late = page.getByLabel("Add your name to the top players");
  await late.fill("Meera");
  await late.press("Enter");
  await late.press("Enter");
  await expect(page.locator("#leader")).toHaveText("Meera 40");
  await answerFirst();
  await page.waitForTimeout(300);
  await expect(page.locator("#leader")).toHaveText("Meera 40");
  expect(sent).toHaveLength(1);

  await page.getByRole("button", { name: "Fly again" }).click();
  await flyOnce(page);
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].key).toBe(sent[0].key);
});

test("all ten players can be seen, whatever the size of the window", async ({ page }) => {
  const ten = Array.from({ length: 10 }, (_, i) => ({ name: `Player ${i}`, score: 30 - i, planets: 25 - i }));
  await shareBoard(page, (route) => route.fulfill({ json: { players: ten, you: { name: "Meera", score: 3, rank: 31 } } }));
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

test("nothing on the home screen covers anything else", async ({ page }) => {
  await shareBoard(page, (route) => route.fulfill({ json: { players: [{ name: "Maximilian Longs", score: 118, planets: 25 }] } }));
  for (const [width, height] of [[760, 292], [667, 375], [932, 430], [1100, 560], [1024, 600], [1280, 600], [1440, 900], [390, 660], [320, 568], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator("#leader")).toHaveText("Maximilian Longs 118");
    await page.evaluate(() => document.fonts.ready);
    const clashes = await page.evaluate(() => {
      const ids = ["#top", "#sound", "#board", "footer a:first-child", "footer a:last-child", "h1", ".title > p:not(.small)", ".title > .small", "#entry"];
      const boxes = ids.map((id) => [id, document.querySelector(id).getBoundingClientRect()]).filter(([, box]) => box.width);
      const outside = boxes.filter(([, b]) => b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth).map(([id]) => `${id} is cut off`);
      const over = boxes.flatMap(([a, p], i) =>
        boxes.slice(i + 1).filter(([, q]) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1).map(([b]) => `${a} covers ${b}`),
      );
      return [...outside, ...over];
    });
    expect.soft(clashes, `${width}x${height}`).toEqual([]);
  }
});

test("the end screen fits a phone on its side, even with a name to change", async ({ page }) => {
  await shareBoard(page, (route, body) =>
    body ? route.fulfill({ status: 409, json: { error: "Somebody else has that name. Pick another." } }) : route.fulfill({ json: { players: others } }),
  );
  await page.setViewportSize({ width: 667, height: 331 });
  await page.goto("/");
  await nameField(page).fill("Ravi");
  await nameField(page).press("Enter");
  await flyOnce(page);
  await expect(page.locator("#late-problem")).toBeVisible();
  for (const id of ["#final", "#reading", "#join", "#late-problem", "#again", "#home"]) {
    await expect(page.locator(id)).toBeInViewport({ ratio: 1 });
  }
});

test("a trip too long to fly again still ends properly", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await playTo(page, 2);
  await page.evaluate(() => (globalThis.orrery.run.releases = Array(4000).fill(1)));
  await loseComet(page);
  await expect(page.getByRole("button", { name: "Fly again" })).toBeVisible();
  await expect(page.locator("#fact")).toContainText("You caught");
});
