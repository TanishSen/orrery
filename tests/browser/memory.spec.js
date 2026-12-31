import { expect, test } from "./players.js";

// What a phone does when it runs short of graphics memory: the pictures the game keeps
// come back empty. `told` is whether the browser says so.
const loseEverything = (page, told) =>
  page.evaluate((told) => {
    const { view } = globalThis.orrery;
    const kept = [...Object.values(view.painted), view.glow, ...view.dress.flatMap((d) => d.sphere?.canvas ?? [])];
    for (const canvas of kept) {
      canvas.width = canvas.width; // empties it
      if (told) canvas.dispatchEvent(new Event("contextrestored"));
    }
  }, told);

// How far the picture is from the plain colors of the sky, in a corner where little is
// drawn: about 0 for a clean sky, and more with everything that is smeared over it.
const smear = (page) =>
  page.evaluate(() => {
    const { canvas, ctx } = globalThis.orrery.view;
    const { data } = ctx.getImageData(0, 0, canvas.width, Math.round(canvas.height / 2));
    let odd = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [red, green, blue] = [data[i], data[i + 1], data[i + 2]];
      const sky = red < 40 && green > 12 && green < 90 && blue > 25 && blue < 130;
      if (!sky) odd++;
    }
    return odd / (data.length / 4);
  });

for (const told of [true, false]) {
  test(`the sky stays clean when the phone runs out of memory, ${told ? "and says so" : "and says nothing"}`, async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => globalThis.orrery?.game.time > 1.5);
    const before = await smear(page);
    expect(before).toBeLessThan(0.12);
    await loseEverything(page, told);
    await page.waitForFunction((t) => globalThis.orrery.game.time > t, (await page.evaluate(() => globalThis.orrery.game.time)) + 4);
    expect(await smear(page)).toBeLessThan(0.12);
    if (!told) return;
    // The painted sky is back too, with its light and its grain.
    const colors = await page.evaluate(() => {
      const { view } = globalThis.orrery;
      const sky = view.painted[view.sky];
      return new Set(new Uint32Array(sky.getContext("2d").getImageData(0, 0, 60, 60).data.buffer)).size;
    });
    expect(colors).toBeGreaterThan(20);
  });
}

test("a paused trip is drawn again when its picture was lost", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your name, for everyone to see").fill("Lost and found");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "play");
  await page.keyboard.press("p");
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  const blank = await page.evaluate(async () => {
    const { canvas, ctx } = globalThis.orrery.view;
    canvas.width = canvas.width;
    canvas.dispatchEvent(new Event("contextrestored"));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return ctx.getImageData(5, 5, 1, 1).data.slice(0, 3).every((v) => v === 0);
  });
  expect(blank).toBe(false);
});
