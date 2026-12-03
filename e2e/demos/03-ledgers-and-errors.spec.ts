import { test, expect } from "@playwright/test";
import {
  demoClick,
  demoSelect,
  demoType,
  installDemoCursor,
  setupEpisode,
  showIntroSplash,
  showOutroSplash,
  type EpisodeContext,
} from "../fixtures/demoHarness";

const NARRATION = {
  ledger:
    "Sheets can be ordered by a column so each row can reference the previous row. In this Ledger, rows sort by date and compute a running balance.",
  ledgerEdit:
    "When we raise the opening balance to two hundred fifty dollars, every running balance and the closing total recalculate in order.",
  org:
    "Self-referencing sheets model hierarchies like an org chart, computing each person's depth and direct report count cleanly.",
  errors:
    "Now let's open the Error tour. In DataCalculator, mistakes are always visible and never silent.",
  diagnostics:
    "Static cycles, typos with suggestions, and ambiguous names appear in the diagnostics list, and clicking any item jumps straight to the source line.",
  checks:
    "Runtime errors like DivideByZero become first-class values recoverable with try, while the Checks tab tracks every assertion and constraint.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "03-ledgers-and-errors",
    title: "Episode 3 — Ordered Ledgers, Self-Refs & Visible Errors",
    narrationLines: Object.values(NARRATION),
  });
});

test.beforeEach(({}, testInfo) => {
  ep?.demo.startSection(testInfo.title);
});

test.afterEach(async ({ page }, testInfo) => {
  const video = page.video();
  if (video) {
    rawVideoPath = await video.path();
  }
  passed = testInfo.status === "passed";
  ep?.demo.endSection(passed ? "passed" : "failed", testInfo.duration);
});

test.afterAll(async () => {
  await ep?.stopAll(passed, rawVideoPath);
});

test("Episode 3: Ordered ledger, org chart self-refs, and visible error diagnostics", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 3",
    title: "Ledgers, Self-Refs & Visible Errors",
    subtitle:
      "Ordered running balances, recursive hierarchies, inline diagnostics, and check suites.",
    commands: ["Ledger", "Org Chart", "Error Tour", "Checks"],
  });

  await page.goto(appUrl);
  await expect(page.locator("#example")).toBeVisible();

  await narrator.speakDuring(page, NARRATION.ledger, async () => {
    await demoSelect(page, page.locator("#example"), "ledger", paced, 500);
    await expect(
      page.locator('#panel-preview input[name="openingBalance"]'),
    ).toBeVisible();
  });

  await narrator.speakDuring(page, NARRATION.ledgerEdit, async () => {
    const openingInput = page.locator(
      '#panel-preview input[name="openingBalance"]',
    );
    await demoType(page, openingInput, "250", paced, 500);
  });
  await expect(page.locator("#panel-preview output").first()).toContainText(
    "262.00",
  );
  await demo.capture(
    page,
    "ledger-updated",
    "Ordered ledger with running balances updated for a $250 opening balance.",
  );

  await narrator.speakDuring(page, NARRATION.org, async () => {
    await demoSelect(page, page.locator("#example"), "org", paced, 500);
    await expect(page.locator("#panel-preview .dc-table")).toBeVisible();
  });
  await demo.capture(
    page,
    "org-chart",
    "Self-referencing Employees sheet computing tree depth and report counts.",
  );

  await narrator.speakDuring(page, NARRATION.errors, async () => {
    await demoSelect(page, page.locator("#example"), "errors", paced, 500);
    await expect(page.locator("#diagnostics .diag-list li").first()).toBeVisible();
  });
  await demo.capture(
    page,
    "error-tour-preview",
    "Error tour showing #DivideByZero, try() recovery, draft 'TBD' text, and diagnostics.",
  );

  await narrator.speakDuring(page, NARRATION.diagnostics, async () => {
    const firstDiagBtn = page.locator("#diagnostics button.diag").first();
    if (await firstDiagBtn.isVisible()) {
      await demoClick(page, firstDiagBtn, paced, 450);
    }
  });

  await narrator.speakDuring(page, NARRATION.checks, async () => {
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="checks"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-checks .summary")).toBeVisible();
  });
  await demo.capture(
    page,
    "error-tour-checks",
    "Checks tab reporting passing assertions, failing checks, and workbook constraints.",
  );

  await showOutroSplash(page, narrator);
});
