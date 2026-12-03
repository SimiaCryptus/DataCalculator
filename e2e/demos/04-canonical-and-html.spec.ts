import { test, expect } from "@playwright/test";
import {
  demoClick,
  demoSelect,
  installDemoCursor,
  setupEpisode,
  showIntroSplash,
  showOutroSplash,
  type EpisodeContext,
} from "../fixtures/demoHarness";

const NARRATION = {
  intro:
    "DataCalculator workbooks are portable data. Let's inspect the Canonical tab on the Shop example.",
  canonical:
    "Every workbook round-trips losslessly between clean canonical source text and structured JSON, ready for version control or external tools.",
  themes:
    "The harness also ships with ThemeCAD OKLCH palettes. Switching from the default theme to Oceanic and Synthwave updates every surface instantaneously.",
  htmlMortgage:
    "Finally, the HTML demos tab shows DataCalculator mounted directly onto plain HTML forms using standard inputs and a text slash x-datacalc script block.",
  htmlViews:
    "And with data-calc-mount and data-calc-sheet attributes, you can render fixed views, editable grids, and live cards without any frontend framework.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "04-canonical-and-html",
    title: "Episode 4 — Canonical JSON, Themes & Plain-HTML Mounting",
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

test("Episode 4: Canonical source/JSON, ThemeCAD palettes, and plain-HTML demos", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 4",
    title: "Canonical Forms, Themes & HTML",
    subtitle:
      "Lossless source/JSON serialization, OKLCH themes, and zero-framework HTML mounting.",
    commands: ["Canonical", "Themes", "HTML Demos"],
  });

  await page.goto(appUrl);
  await expect(page.locator("#example")).toBeVisible();

  await narrator.speakDuring(page, NARRATION.intro, async () => {
    await demoSelect(page, page.locator("#example"), "shop", paced, 450);
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="canonical"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-canonical")).toContainText(
      "JSON round-trip is lossless",
    );
  });

  await narrator.say(page, NARRATION.canonical);
  await demo.capture(
    page,
    "canonical-roundtrip",
    "Canonical source text and lossless JSON representation of the Shop workbook.",
  );

  await narrator.speakDuring(page, NARRATION.themes, async () => {
    await demoSelect(page, page.locator("#theme"), "oceanic", paced, 500);
    await demoSelect(page, page.locator("#theme"), "synthwave", paced, 500);
  });
  await demo.capture(
    page,
    "theme-synthwave",
    "Harness styled live with the ThemeCAD Synthwave OKLCH palette.",
  );

  await narrator.speakDuring(page, NARRATION.htmlMortgage, async () => {
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="html"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-html iframe.demo-frame")).toBeVisible();
  });
  await demo.capture(
    page,
    "html-demo-mortgage",
    "Plain HTML mortgage calculator mounted via data-calc attributes.",
  );

  await narrator.speakDuring(page, NARRATION.htmlViews, async () => {
    const viewsBtn = page
      .locator("#panel-html .segmented button")
      .nth(1);
    await demoClick(page, viewsBtn, paced, 500);
    await expect(viewsBtn).toHaveAttribute("aria-pressed", "true");
    // Give the iframe a moment to load views.html
    await page.waitForTimeout(paced ? 600 : 200);
  });
  await demo.capture(
    page,
    "html-demo-views",
    "Plain HTML fixed views, editable grid, and filtered card template demo.",
  );

  await showOutroSplash(page, narrator);
});
