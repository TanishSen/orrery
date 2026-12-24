// Several people at once, each in a browser of their own.
import { alone, count, expect, flyOnce, loseComet, nameField, play, playTo, rows, test, word } from "./players.js";

const newcomer = async (browser, baseURL, options = {}) => {
  // Drawn at one dot a pixel, so that a slow machine can draw several at once.
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, ...options });
  const page = await context.newPage();
  await page.goto("/");
  return page;
};
const mode = (page) => page.locator("html");
const names = (page) => rows(page).locator(".who");

// Takes the connection away, and gives it back.
const cut = (page) =>
  page.evaluate(() => {
    globalThis.Real = WebSocket;
    globalThis.WebSocket = function () {
      throw new Error("no network");
    };
    dispatchEvent(new Event("offline"));
  });
const mend = (page) =>
  page.evaluate(() => {
    globalThis.WebSocket = globalThis.Real;
    dispatchEvent(new Event("online"));
  });

test("nobody can start without a name", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#name-problem")).toHaveText("Add a name to play.");
  await expect(nameField(page)).toBeFocused();
  await nameField(page).blur();
  await page.keyboard.press("Space");
  await page.locator("#sky").click({ position: { x: 40, y: 300 } });
  await expect(mode(page)).toHaveAttribute("data-mode", "title");
  for (const [name, problem] of [["<b>", /letters, numbers/], ["a", /at least two/], ["   ", /Add a name/], ["sh1thead", /Pick another/]]) {
    await nameField(page).fill(name);
    await nameField(page).press("Enter");
    await expect(page.locator("#name-problem")).toHaveText(problem);
    await expect(mode(page)).toHaveAttribute("data-mode", "title");
  }
  await expect(rows(page)).toHaveCount(0);
  await nameField(page).fill("  Asha   Rao ");
  await nameField(page).press("Enter");
  await expect(mode(page)).toHaveAttribute("data-mode", "play");
  await expect(names(page)).toHaveText(["Asha Rao"]);
});

test("four players see each other join, score, pass and leave", async ({ browser, baseURL }) => {
  test.slow(); // five browsers are a lot to draw without a graphics card
  const people = await Promise.all(["Asha", "Ravi", "Meera", "Kabir"].map(async (name) => ({ name, page: await newcomer(browser, baseURL) })));
  const watcher = await newcomer(browser, baseURL);
  await expect(watcher.locator("#live .empty")).toHaveText("No trips yet today.");
  await Promise.all(people.map(({ page, name }) => play(page, name)));
  await expect(count(watcher)).toHaveText("4 playing");
  await expect(rows(watcher)).toHaveCount(4);

  const goals = [2, 9, 5, 7];
  const scores = await Promise.all(
    people.map(async ({ page }, i) => {
      await playTo(page, goals[i]);
      await loseComet(page); // which can catch one more on the way
      return page.evaluate(() => globalThis.orrery.game.score);
    }),
  );
  const order = people.map(({ name }, i) => [name, scores[i]]).sort((a, b) => b[1] - a[1]);
  if (new Set(scores).size === 4) await expect(names(watcher)).toHaveText(order.map(([name]) => name));
  await expect(rows(watcher).locator(".points")).toHaveText(order.map(([, score]) => String(score)));
  // Everybody is shown the same thing, with themselves marked in it.
  for (const { page, name } of people) {
    await expect(rows(page).locator(".points")).toHaveText(order.map(([, score]) => String(score)));
    await expect(page.locator("#live .mine .who")).toHaveText(name);
    await expect(page.locator("#place")).toHaveText(/^You are (1st|2nd|3rd|4th) today and (1st|2nd|3rd|4th) of all time\.$/);
  }
  await expect(count(watcher)).toHaveText("4 here");
  await people[0].page.context().close();
  await expect(count(watcher)).toHaveText("3 here");
  await expect(rows(watcher).filter({ hasText: "Asha" })).toHaveAttribute("data-state", "disconnected");
  await Promise.all([...people.slice(1).map(({ page }) => page), watcher].map((page) => page.context().close()));
});

test("the score on the panel follows the score on the screen", async ({ browser, page, baseURL }) => {
  const watcher = await newcomer(browser, baseURL);
  await page.goto("/");
  await play(page);
  for (const goal of [1, 3, 5]) {
    await playTo(page, goal);
    const score = await page.evaluate(() => globalThis.orrery.game.score);
    if (await page.evaluate(() => globalThis.orrery.game.phase === "lost")) break;
    await expect(watcher.locator("#live .points")).toHaveText(String(score));
  }
  await watcher.context().close();
});

test("loading the page again doesn't make another player", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  const score = await page.locator("#final").textContent();
  for (let i = 0; i < 3; i++) {
    await page.reload();
    await expect(names(page)).toHaveText(["Asha"]);
    await expect(rows(page).locator(".points")).toHaveText(score);
    await expect(count(page)).toHaveText("1 here");
    await expect(nameField(page)).toHaveValue("Asha");
  }
  // And they can fly at once.
  await page.keyboard.press("Space");
  await expect(mode(page)).toHaveAttribute("data-mode", "play");
  await expect(rows(page)).toHaveCount(1);
});

test("two tabs are the same player", async ({ page, context }) => {
  await page.goto("/");
  const other = await context.newPage();
  await other.goto("/");
  await expect(word(other)).toHaveText("Live");
  await play(page);
  await expect(other.locator("#live .mine")).toHaveText(/Asha/);
  await expect(rows(other)).toHaveCount(1);
  await expect(count(other)).toHaveText("1 playing");
});

test("a taken name is explained, and another is offered", async ({ browser, page, baseURL }) => {
  const first = await newcomer(browser, baseURL);
  await play(first, "Ravi");
  await page.goto("/");
  await nameField(page).fill("ravi");
  await nameField(page).press("Enter");
  await expect(page.locator("#name-problem")).toHaveText("Somebody else is ravi. ravi 2 is free.");
  await expect(nameField(page)).toHaveValue("ravi 2");
  await expect(mode(page)).toHaveAttribute("data-mode", "title");
  await nameField(page).press("Enter");
  await expect(mode(page)).toHaveAttribute("data-mode", "play");
  await expect(names(page)).toHaveText(["Ravi", "ravi 2"]);
  await first.context().close();
});

test("a trip goes on through a lost connection, and still counts", async ({ page, server }) => {
  await page.goto("/");
  await play(page);
  await playTo(page, 1);
  await expect(word(page)).toHaveText("Live");
  // The line is cut, and nobody answers for a while.
  await cut(page);
  await expect(word(page)).toHaveText("Reconnecting");
  await expect(count(page)).toBeHidden();
  const before = await page.evaluate(() => globalThis.orrery.game.time);
  await playTo(page, 4);
  expect(await page.evaluate(() => globalThis.orrery.game.time)).toBeGreaterThan(before);
  const score = await page.evaluate(() => globalThis.orrery.game.score);
  await mend(page);
  await expect(word(page)).toHaveText("Live");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).locator(".points")).toHaveText(String(score));
  await loseComet(page);
  await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.");
  expect((await server.store.board())[0].score).toBe(Number(await page.locator("#final").textContent()));
});

test("a trip that ends offline is counted when the line is back", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await playTo(page, 1);
  await cut(page);
  await flyOnce(page, 3);
  await expect(page.locator("#place")).toHaveText("This trip will count when you are connected again.");
  await mend(page);
  await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.");
});

test("a trip begun while the line was down counts too", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText(/1st today/);
  await cut(page);
  await page.getByRole("button", { name: "Fly again" }).click();
  await flyOnce(page, 4);
  await expect(page.locator("#place")).toHaveText("This trip will count when you are connected again.");
  const score = await page.locator("#final").textContent();
  await mend(page);
  // The server takes as long to check it as it took to fly.
  await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.", { timeout: 25000 });
  await expect(rows(page).locator(".points")).toHaveText(score);
});

test("a trip counts when the line drops before the answer comes", async ({ page }) => {
  let drop = true;
  await page.routeWebSocket("**/live", (ws) => {
    const server = ws.connectToServer();
    server.onMessage((text) => {
      if (!drop || JSON.parse(text).t !== "over") return ws.send(text);
      drop = false;
      ws.close();
    });
  });
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.");
  expect(drop).toBe(false);
});

test("somebody who plays before the server has answered is counted", async ({ page }) => {
  await page.routeWebSocket("**/live", (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((text) => setTimeout(() => server.send(text), 700));
  });
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.");
});

test("a new name picked while the line was down is kept", async ({ page }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await page.locator("#home").click();
  if (await page.locator("#players").evaluate((d) => d.open)) await page.locator("#players button").click();
  await cut(page);
  await play(page, "Meera");
  await mend(page);
  await expect(names(page)).toHaveText(["Meera"]);
  await expect(word(page)).toHaveText("Live");
});

test("without a live server the game says so, and keeps scores here", async ({ page }) => {
  await alone(page);
  await page.goto("/");
  await expect(word(page)).toHaveText("Offline");
  await expect(page.locator("#live .empty")).toHaveText("Scores stay on this device.");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#name-problem")).toHaveText("Add a name to play.");
  await play(page, "Meera");
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("Meera is number 1 on this device.");
  await page.locator("#home").click();
  await expect(page.locator("[data-board] li:visible")).toContainText("Meera");
  await expect(page.locator("[data-board] .where:visible")).toBeVisible();
  await page.reload();
  await expect(nameField(page)).toHaveValue("Meera");
});

test("with storage switched off, a player lasts for the visit", async ({ page }) => {
  await page.addInitScript(() => (Storage.prototype.setItem = () => { throw new Error("full"); }));
  await page.goto("/");
  await play(page, "Meera");
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.");
  await page.getByRole("button", { name: "Fly again" }).click();
  await expect(mode(page)).toHaveAttribute("data-mode", "play");
  await expect(rows(page)).toHaveCount(1);
  // They are still themselves on another line.
  await cut(page);
  await expect(word(page)).toHaveText("Reconnecting");
  await mend(page);
  await expect(word(page)).toHaveText("Live");
  await expect(names(page)).toHaveText(["Meera"]);
  await expect(page.locator("#live .mine")).toHaveCount(1);
});

test("a server that never answers is called offline in the end", async ({ page }) => {
  test.slow();
  await page.routeWebSocket("**/live", (ws) => ws.close());
  await page.goto("/");
  await expect(word(page)).toHaveText(/Connecting|Reconnecting/);
  await expect(word(page)).toHaveText("Offline", { timeout: 20000 });
  await play(page, "Meera");
});

test("a page left alone says it is paused, and goes on at a touch", async ({ page, browser, baseURL }) => {
  await page.clock.install();
  await page.goto("/");
  await play(page, "Asha");
  await flyOnce(page);
  await page.locator("#home").click();
  await expect(word(page)).toHaveText("Live");
  await page.clock.fastForward("11:00");
  await expect(word(page)).toHaveText("Paused", { timeout: 20000 });
  await expect(count(page)).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator("#live .empty")).toHaveText("Tap or click to see who is here.");
  // Somebody comes while nobody is looking.
  const other = await newcomer(browser, baseURL);
  await play(other, "Kabir");
  await expect(word(page)).toHaveText("Paused");
  // Any touch does, and that one doesn't start a trip.
  await page.locator("#sky").dispatchEvent("pointerdown", { button: 0 });
  await expect(word(page)).toHaveText("Live");
  await expect(mode(page)).toHaveAttribute("data-mode", "title");
  await expect(names(page)).toHaveText(["Asha", "Kabir"]);
  await expect(count(page)).toHaveText("1 playing");
  await other.context().close();
  // Moving the mouse is enough.
  await page.clock.fastForward("11:00");
  await expect(word(page)).toHaveText("Paused", { timeout: 20000 });
  await page.locator("#sky").dispatchEvent("pointermove");
  await expect(word(page)).toHaveText("Live");
});

test("sending a score by hand does nothing", async ({ page, server }) => {
  await page.goto("/");
  await play(page);
  await page.evaluate(() => {
    const { game, run, live } = globalThis.orrery;
    game.score = 9999;
    run.releases.push(5, 6, 7);
    live.progress(run, 400000);
  });
  await page.waitForTimeout(600);
  expect((await server.store.update()).top.map((p) => p.score)).toEqual([0]);
  await expect(rows(page).locator(".points")).toHaveText("0");
});

test("the panel can be folded, stays as it was left, and lets taps through", async ({ page }) => {
  await page.goto("/");
  await play(page);
  const toggle = page.locator("#live-toggle");
  const phone = page.viewportSize().width <= 740; // where it starts folded, for want of room
  await expect(toggle).toHaveAttribute("aria-expanded", String(!phone));
  if (phone) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#live-list")).toBeVisible();
  await toggle.click();
  await expect(page.locator("#live-list")).toBeHidden();
  await expect(toggle).not.toBeFocused();
  await expect(page.locator("#live-rank")).toHaveText("1st");
  // The button doesn't let the comet go, but the space key still does.
  expect(await page.evaluate(() => globalThis.orrery.run.releases.length)).toBe(0);
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await play(page);
  const row = await rows(page).first().boundingBox();
  await page.mouse.click(row.x + 40, row.y + 10);
  await expect.poll(() => page.evaluate(() => globalThis.orrery.run.releases.length)).toBe(1);
});

test("somebody can ask to be forgotten", async ({ page, server }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText(/1st today/);
  await page.locator("#home").click();
  if (await page.locator("#players").evaluate((d) => d.open)) await page.locator("#players button").click();
  await page.locator("#about").click();
  await page.locator("#forget").click();
  await expect(rows(page)).toHaveCount(0);
  await expect(nameField(page)).toHaveValue("");
  expect(await server.store.board()).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("orrery.token"))).toBeNull();
  await play(page);
  await expect(rows(page)).toHaveCount(1);
});

const forget = async (page) => {
  await page.locator("#about").click();
  await page.locator("#forget").click();
};

test("somebody forgotten in one tab is forgotten in the others", async ({ page, context, server }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.locator("#live .mine")).toHaveText(/Asha/);
  await forget(other);
  await expect(rows(page)).toHaveCount(0);
  await expect(nameField(page)).toHaveValue("");
  await expect(word(page)).toHaveText("Live");
  await page.waitForTimeout(1500); // long enough for either to ask for the name again
  expect(await server.store.taken(["asha"])).toEqual([false]);
  expect(await server.store.board()).toEqual([]);
});

test("somebody who asks to be forgotten without a connection is forgotten later", async ({ page, server }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await expect(page.locator("#place")).toHaveText(/1st today/);
  await page.locator("#home").click();
  if (await page.locator("#players").evaluate((d) => d.open)) await page.locator("#players button").click();
  await cut(page);
  await forget(page);
  await expect(page.locator("#privacy").getByRole("status")).toHaveText(/not connected now/);
  await expect(nameField(page)).toHaveValue("");
  expect(await server.store.taken(["asha"])).toEqual([true]);
  await page.reload(); // even if the page is loaded again first
  await expect(rows(page)).toHaveCount(0);
  await expect.poll(() => server.store.taken(["asha"])).toEqual([false]);
  expect(await server.store.board()).toEqual([]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("orrery.token"))).toBeNull();
  await play(page, "Meera");
  await expect(names(page)).toHaveText(["Meera"]);
});

test("somebody the server has already forgotten can still ask, and play on", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("been")) return;
    sessionStorage.setItem("been", "1");
    localStorage.setItem("orrery.token", "a secret from before the server lost everything");
    localStorage.setItem("orrery.name", "Asha");
  });
  let lines = 0;
  await page.routeWebSocket("**/live", (ws) => (++lines === 2 ? ws.close() : ws.connectToServer())); // even if asking fails at first
  await page.goto("/");
  await expect(word(page)).toHaveText("Live");
  await forget(page);
  await expect(nameField(page)).toHaveValue("");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("orrery.token"))).toBeNull();
  await play(page, "Meera");
  await expect(names(page)).toHaveText(["Meera"]);
});

test("a tab opened without a connection forgets with the others", async ({ page, context }) => {
  await page.goto("/");
  await play(page);
  await flyOnce(page);
  await page.locator("#home").click();
  if (await page.locator("#players").evaluate((d) => d.open)) await page.locator("#players button").click();
  const other = await context.newPage();
  await other.routeWebSocket("**/live", (ws) => ws.close());
  await other.goto("/");
  await expect(nameField(other)).toHaveValue("Asha");
  await forget(page);
  await expect(nameField(page)).toHaveValue("");
  await expect(nameField(other)).toHaveValue("");
});

test.describe("a server that asks everybody to connect again", () => {
  test.use({ times: { turn: 1500 } });
  test("changes the line without anybody noticing", async ({ page }) => {
    await page.goto("/");
    const words = await page.evaluateHandle(() => {
      const seen = [];
      new MutationObserver(() => seen.push(document.getElementById("live-word").textContent)).observe(document.getElementById("live-word"), { childList: true, characterData: true, subtree: true });
      return seen;
    });
    await expect(word(page)).toHaveText("Live");
    await play(page);
    await page.waitForTimeout(5000);
    await flyOnce(page, 2);
    await expect(page.locator("#place")).toHaveText("You are 1st today and 1st of all time.");
    expect((await words.jsonValue()).filter((w) => w !== "Live")).toEqual([]);
    await expect(rows(page)).toHaveCount(1);
  });
});

test.describe("a demo", () => {
  test("is never called live", async ({ page }) => {
    const { startServer } = await import("../../server/index.js");
    const server = await startServer({ port: 0, demo: true });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await expect(word(page)).toHaveText("Demo");
    await expect(rows(page)).not.toHaveCount(0);
    await expect(word(page)).toHaveText("Demo");
    await server.close();
  });
});

test("the game keeps its pace while the panel changes", async ({ page, server }) => {
  await page.goto("/");
  await play(page);
  await server.fill(Array.from({ length: 6 }, (_, i) => [`Player ${i}`, 10 + i]));
  // How much of the time the game keeps up with the clock.
  const pace = () =>
    page.evaluate(async () => {
      const { orrery } = globalThis;
      const [game, wall] = [orrery.game.time, performance.now()];
      await new Promise((done) => setTimeout(done, 1500));
      return (orrery.game.time - game) / ((performance.now() - wall) / 1000);
    });
  // Ten changes a second, which is more than a hundred players make.
  let n = 0;
  const change = async () => {
    n++;
    const id = `filler-${n % 6}`;
    server.store.publish(await server.store.update([{ id, conn: id, state: "playing", run: n % 9, score: 20 + n, lease: 1e7, fresh: true }]));
  };
  let [calm, busy] = [0, 0];
  for (let i = 0; i < 3; i++) {
    calm += (await pace()) / 3;
    const timer = setInterval(change, 100);
    busy += (await pace()) / 3;
    clearInterval(timer);
  }
  expect(n).toBeGreaterThan(30);
  // Steps are only dropped when a frame takes more than a twentieth of a second. A
  // machine too slow for that has to do as well as it does with nothing changing.
  expect(busy, `${calm.toFixed(2)} with nothing changing`).toBeGreaterThan(Math.min(0.9, calm * 0.8));
});

test("the glass clears while the comet is under it", async ({ page }) => {
  await page.goto("/");
  await play(page);
  const panel = page.locator("#live");
  // Stretches the panel over the whole sky, where the comet can't help being under it.
  const cover = (style) =>
    panel.evaluate((el, style) => {
      el.style.cssText = style;
      dispatchEvent(new Event("resize"));
    }, style);
  await cover("inset: 0; width: auto; transform: none");
  await expect(panel).toHaveAttribute("data-clear", "");
  await cover("inset: -90px auto auto -90px; width: 40px; height: 40px; min-height: 0; transform: none");
  await expect(panel).not.toHaveAttribute("data-clear");
});
