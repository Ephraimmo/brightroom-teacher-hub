import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

/**
 * Acceptance suite (tracker P10-12, docs/acceptance.md): each role's pages and
 * main journeys. Kept out of `npm run test:e2e` and CI until it has been run
 * and fixed once.
 *
 *   npm run test:acceptance                      demo mode on the local dev server
 *   E2E_BASE_URL=https://<staging> npm run test:acceptance   demo mode on staging
 */
export default defineConfig({
  ...base,
  testDir: "./e2e/acceptance",
  testIgnore: [],
  // Each role visits many pages, and the dev server compiles each one on first use.
  timeout: 180_000,
});
