import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  timeout: 60000, // the game slows down with the machine it runs on
  expect: { timeout: 10000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions: { executablePath: process.env.CHROMIUM } } },
    { name: "iphone", use: devices["iPhone 15"] }, // Safari's engine
  ],
});
