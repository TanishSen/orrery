// The profile, and the same player on a second device.
import { startServer } from "../../server/index.js";
import { expect, flyOnce, play, test as base } from "./players.js";

const PIN = "482915";
const test = base.extend({
  server: async ({}, use) => {
    const server = await startServer({ port: 0, scoresOnly: true, limits: { visits: 1e6, joins: 1e6 }, log: () => {} });
    await use(server);
    await server.close();
  },
  // A second device: a browser that shares nothing with the first.
  other: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    await use(page);
    expect(errors).toEqual([]);
    await context.close();
  },
});
const who = (page) => page.locator("#who");
const close = (page) => page.locator("dialog[open]").getByRole("button", { name: "Close" }).click();

async function newPlayer(page, name) {
  await page.goto("/");
  await play(page, name);
  await flyOnce(page, 2);
  await page.reload();
  await expect(who(page)).toHaveText("Profile");
}

async function setPin(page, pin = PIN) {
  await who(page).click();
  await page.locator("#new-pin").fill(pin);
  await page.locator("#pin-form").getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#profile-said")).toHaveText("Your PIN is saved.");
}

async function signIn(page, name, pin) {
  await page.locator("#signin-name").fill(name);
  await page.locator("#signin-pin").fill(pin);
  await page.locator("#signin-pin").press("Enter");
}

test("a player sets a PIN and goes on with the same score on another device", async ({ page, other, server }) => {
  await newPlayer(page, "Asha");
  await who(page).click();
  await page.locator("#new-pin").fill("123456");
  await page.locator("#new-pin").press("Enter");
  await expect(page.locator("#pin-problem")).toHaveText("That one is easy to guess. Pick another.");
  await close(page);
  await setPin(page);
  await close(page);
  const [{ id, score }] = await server.store.board();

  // Typing the name alone doesn't let them in, but shows the way.
  await other.locator("#name").fill("Asha");
  await other.locator("#play").click();
  await expect(other.locator("#name-problem")).toContainText("Somebody else is Asha.");
  await expect(who(other)).toHaveText("That's me");
  await who(other).click();
  await expect(other.locator("#signin-name")).toHaveValue("Asha");
  await signIn(other, "Asha", "482916");
  await expect(other.locator("#signin-problem")).toHaveText("That name and PIN don't go together.");
  await signIn(other, "Asha", PIN);
  await expect(other.locator("#signin")).toBeHidden();
  await expect(other.locator("#name")).toHaveValue("Asha");
  await expect(other.locator("#name-problem")).toBeHidden();
  await who(other).click();
  await expect(other.locator("#profile-facts")).toHaveText(`Best score ${score}. 0 life stars.`);
  await close(other);

  // It is one player, with one place on the board, and stays so after a reload.
  await other.reload();
  await expect(who(other)).toHaveText("Profile");
  await play(other);
  await flyOnce(other, score + 2);
  await expect.poll(async () => (await server.store.board()).map((p) => p.id)).toEqual([id]);
  expect((await server.store.board())[0].score).toBeGreaterThan(score);
});

test("a name changed on one device is the name on the other", async ({ page, other, server }) => {
  await newPlayer(page, "Asha");
  await setPin(page);
  await close(page);
  await who(other).click();
  await signIn(other, "Asha", PIN);
  await expect(who(other)).toHaveText("Profile");

  await who(page).click();
  await page.locator("#new-name").fill("x");
  await page.locator("#new-name").press("Enter");
  await expect(page.locator("#rename-problem")).toHaveText("Use at least two letters.");
  await page.locator("#new-name").fill("Asha K");
  await page.locator("#new-name").press("Enter");
  await expect(page.locator("#profile-said")).toHaveText("You are Asha K now.");
  await close(page);
  await expect(page.locator("#name")).toHaveValue("Asha K");

  await other.reload();
  await expect(other.locator("#name")).toHaveValue("Asha K");
  await play(other); // and playing there doesn't change it back
  expect((await server.store.board()).map((p) => p.name)).toEqual(["Asha K"]);
});

test("a taken name can't be saved in the profile", async ({ page, other }) => {
  await play(other, "Ravi");
  await newPlayer(page, "Asha");
  await who(page).click();
  await page.locator("#new-name").fill("ravi");
  await page.locator("#new-name").press("Enter");
  await expect(page.locator("#rename-problem")).toContainText("Somebody else is ravi.");
  await close(page);
  await expect(page.locator("#name")).toHaveValue("Asha");
});

test("signing out leaves nothing behind, and the PIN brings it back", async ({ page }) => {
  await newPlayer(page, "Asha");
  await who(page).click();
  await expect(page.locator("#sign-out")).toBeHidden(); // there would be no way back
  await close(page);
  await setPin(page);
  await page.locator("#sign-out").click();
  await expect(page.locator("#profile")).toBeHidden();
  await expect(who(page)).toHaveText("I have a PIN");
  await expect(page.locator("#name")).toHaveValue("");
  await page.reload();
  await expect(who(page)).toHaveText("I have a PIN");
  await who(page).click();
  await signIn(page, "asha", PIN);
  await expect(who(page)).toHaveText("Profile");
  await expect(page.locator("#name")).toHaveValue("Asha");
});
