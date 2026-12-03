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
  intro:
    "DataCalculator replaces fragile lookups with typed sheets and explicit references. Let's load the Invoice example.",
  sheets:
    "Here, OrderLines reference both Orders and Products by identity, and each order aggregates its matching lines automatically.",
  editQty:
    "Watch what happens when we raise the quantity on the first order line from three to five. Subtotal, discount, tax, and the grand total update together.",
  override:
    "Discount is marked overridable. We can type a negotiated discount right into the cell, and DataCalculator visibly flags the override while keeping the original formula.",
  console:
    "In the Console tab, we can add live watch expressions like the sum of all line quantities, which stay up to date as the workbook changes.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "02-relational-sheets",
    title: "Episode 2 — Relational Sheets, Overrides & Console",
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

test("Episode 2: Relational sheets, live grid editing, overrides, and watch console", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 2",
    title: "Relational Sheets & Overrides",
    subtitle:
      "Typed tables, reverse relations, explicit cell overrides, and live console watches.",
    commands: ["Invoice Example", "Grid Edit", "Overrides", "Console"],
  });

  await page.goto(appUrl);
  await expect(page.locator("#example")).toBeVisible();

  await narrator.speakDuring(page, NARRATION.intro, async () => {
    await demoSelect(page, page.locator("#example"), "invoice", paced, 500);
    await expect(page.locator("#panel-preview .dc-table").first()).toBeVisible();
  });

  await narrator.say(page, NARRATION.sheets);
  await demo.capture(
    page,
    "invoice-overview",
    "Invoice workbook with Orders, OrderLines, and Products tables plus grandTotal.",
  );

  await narrator.speakDuring(page, NARRATION.editQty, async () => {
    // Second table is OrderLines; edit first row's quantity input
    const qtyInput = page
      .locator('#panel-preview .dc-table')
      .nth(1)
      .locator('tbody tr')
      .first()
      .locator('input[type="number"]');
    await demoType(page, qtyInput, "5", paced, 400);
    await qtyInput.press("Tab");
  });
  await demo.capture(
    page,
    "invoice-qty-edited",
    "Grand total and order subtotal recalculated after changing quantity to 5.",
  );

  await narrator.speakDuring(page, NARRATION.override, async () => {
    // First table is Orders; discount column has an editable input because it is overridable
    const discountInput = page
      .locator("#panel-preview .dc-table")
      .first()
      .locator("tbody tr")
      .first()
      .locator('input[type="number"]');
    await demoType(page, discountInput, "15", paced, 400);
    await discountInput.press("Tab");
    await expect(
      page.locator('#panel-preview td[data-overridden="true"]').first(),
    ).toBeVisible();
  });
  await demo.capture(
    page,
    "invoice-override",
    "Overridden discount cell clearly marked alongside its original formula value.",
  );

  await narrator.speakDuring(page, NARRATION.console, async () => {
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="console"]'),
      paced,
      450,
    );
    const consoleInput = page.locator("#panel-console .console-input");
    await demoType(
      page,
      consoleInput,
      "SUM(OrderLines.quantity)",
      paced,
      350,
    );
    await demoClick(
      page,
      page.locator('#panel-console button[type="submit"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-console ul.watches")).toContainText(
      "SUM(OrderLines.quantity)",
    );
  });
  await demo.capture(
    page,
    "invoice-console",
    "Watch console evaluating SUM(OrderLines.quantity) and built-in watch expressions.",
  );

  await showOutroSplash(page, narrator);
});
