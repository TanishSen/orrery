// The page of a server that only keeps the board.
import { startServer } from "../../server/index.js";
import { expect, flyOnce, play, test } from "./players.js";

test("without live play the panel is gone, and a score still reaches everybody's board", async ({ page, context }) => {
  const server = await startServer({ port: 0, scoresOnly: true, limits: { visits: 1e6, joins: 1e6 }, log: () => {} });
  const url = `http://127.0.0.1:${server.port}`;
  try {
    const other = await context.browser().newPage();
    await other.clock.install();
    await other.goto(url);
    await page.goto(url);
    await expect(page.locator("#live")).toBeHidden();
    await page.fill("#name", "Asha");
    await page.click("#play");
    await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
    await flyOnce(page, 3);
    await expect(page.locator("#place")).toHaveText("You are 1st of all time.");
    await expect(page.locator("#live")).toBeHidden();
    // Nobody else is connected any more, but they look at the board about once a minute.
    await other.clock.fastForward(5000);
    await expect.poll(() => server.live.size).toBe(0);
    await other.clock.fastForward(75_000); // not frame by frame, which takes Safari's engine minutes
    await expect(other.locator("#board ol li, #players ol li").first()).toContainText("Asha");
    await other.close();
  } finally {
    await server.close();
  }
});

test.describe("connecting only when there is something to say", () => {
  let server;
  let lines; // how many connections there have been
  test.beforeEach(async ({ page }) => {
    server = await startServer({ port: 0, scoresOnly: true, limits: { visits: 1e6, joins: 1e6 }, log: () => {} });
    lines = 0;
    page.on("websocket", () => lines++);
    await page.goto(`http://127.0.0.1:${server.port}`);
  });
  test.afterEach(() => server.close());
  const alone = () => expect.poll(() => server.live.size, { timeout: 15000 }).toBe(0);
  const status = (page) => page.evaluate(() => globalThis.orrery.live.status);

  test("the line is hung up while they fly, and the trip counts at the end", async ({ page }) => {
    await play(page, "Asha");
    await alone();
    expect(await status(page)).toBe("live");
    const before = lines; // one or two: a slow machine hangs up before the name is typed
    await flyOnce(page, 3);
    await expect(page.locator("#place")).toHaveText("You are 1st of all time.");
    expect(lines).toBe(before + 1);
    await alone();
    await page.getByRole("button", { name: "Fly again" }).click();
    await flyOnce(page, 5);
    await expect.poll(async () => (await server.store.board())[0].score).toBeGreaterThanOrEqual(5);
    expect(lines).toBe(before + 2);
  });

  test("a trip that ends without a connection counts after the page was closed", async ({ page }) => {
    await play(page, "Asha");
    await alone();
    await page.evaluate(() => {
      globalThis.WebSocket = function () {
        throw new Error("no network");
      };
      dispatchEvent(new Event("offline"));
    });
    await flyOnce(page, 4);
    await expect(page.locator("#place")).toHaveText("This trip will count when you are connected again.");
    expect(await server.store.board()).toEqual([]);
    await page.reload();
    await expect.poll(async () => (await server.store.board())[0]?.score).toBeGreaterThanOrEqual(4);
    expect(await page.evaluate(() => localStorage.getItem("orrery.trip"))).toBeNull();
    await play(page); // and the next one begins on a ticket of its own
    expect(await page.evaluate(() => globalThis.orrery.live.follows(globalThis.orrery.run))).toBe(true);
  });

  test("a name, a PIN and being forgotten bring the line back", async ({ page }) => {
    await play(page, "Asha");
    await flyOnce(page, 2);
    await page.reload();
    await expect(page.locator("#who")).toHaveText("Profile");
    await alone();
    await page.locator("#who").click();
    await page.locator("#new-name").fill("Asha K");
    await page.locator("#new-name").press("Enter");
    await expect(page.locator("#profile-said")).toHaveText("You are Asha K now.");
    await alone();
    await page.locator("#new-pin").fill("482915");
    await page.locator("#new-pin").press("Enter");
    await expect(page.locator("#profile-said")).toHaveText("Your PIN is saved.");
    await page.locator("#profile").getByRole("button", { name: "Close" }).click();
    await alone();
    await page.locator("#about").click();
    await page.locator("#forget").click();
    await expect(page.locator("#privacy")).toBeHidden();
    expect(await server.store.board()).toEqual([]);
    await alone();
  });
});
