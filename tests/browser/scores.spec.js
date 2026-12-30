// The page of a server that only keeps the board.
import { startServer } from "../../server/index.js";
import { expect, flyOnce, test } from "./players.js";

test("without live play the panel is gone, and a score still reaches everybody's board", async ({ page, context }) => {
  const server = await startServer({ port: 0, scoresOnly: true, limits: { visits: 1e6, joins: 1e6 }, log: () => {} });
  const url = `http://127.0.0.1:${server.port}`;
  try {
    const other = await context.browser().newPage();
    await other.goto(url);
    await page.goto(url);
    await expect(page.locator("#live")).toBeHidden();
    await page.fill("#name", "Asha");
    await page.click("#play");
    await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
    await flyOnce(page, 3);
    await expect(page.locator("#place")).toHaveText("You are 1st of all time.");
    await expect(page.locator("#live")).toBeHidden();
    await expect(other.locator("#board ol li, #players ol li").first()).toContainText("Asha");
    await other.close();
  } finally {
    await server.close();
  }
});
