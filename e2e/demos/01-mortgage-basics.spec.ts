import { test, expect } from "@playwright/test";
import {
  demoClick,
  demoType,
  installDemoCursor,
  setupEpisode,
  showIntroSplash,
  showOutroSplash,
  type EpisodeContext,
} from "../fixtures/demoHarness";

const NARRATION = {
  intro:
    "Welcome to DataCalculator. Instead of grid coordinates like B2 or F37, every value has a name, a type, and a clear formula.",
  liveEdit:
    "The preview panel mounts a live form directly from the workbook. Let's change the principal to four hundred fifty thousand and the term to fifteen years.",
  values:
    "Switching to the Values tab shows every parameter, its type, and its current formatted result.",
  graph:
    "Because formulas are pure, DataCalculator automatically computes the exact evaluation order and dependency graph, complete with a Mermaid diagram.",
  changes:
    "Finally, the Changes tab logs each batched recalculation so you can see exactly which nodes updated after every edit.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "01-mortgage-basics",
    title: "Episode 1 — Live Formulas & Dependency Graph",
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

test("Episode 1: Mortgage calculator, live recalculation, and dependency graph", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 1",
    title: "Live Formulas & Dependency Graph",
    subtitle:
      "Named inputs, instant recalculation, typed values, and automatic dependency ordering.",
    commands: ["Preview Form", "Values", "Graph", "Changes"],
  });

  await page.goto(appUrl);
  await expect(page.locator("#panel-preview .dc-form")).toBeVisible();
  await expect(page.locator("#panel-preview output").first()).toContainText(
    "1,896.20",
  );

  await narrator.say(page, NARRATION.intro);
  await demo.capture(
    page,
    "mortgage-initial",
    "Initial mortgage calculator workbook with live form preview.",
  );

  await narrator.speakDuring(page, NARRATION.liveEdit, async () => {
    const principalInput = page.locator(
      '#panel-preview input[name="principal"]',
    );
    const yearsInput = page.locator('#panel-preview input[name="years"]');
    await demoType(page, principalInput, "450000", paced, 500);
    await demoType(page, yearsInput, "15", paced, 500);
  });
  await expect(page.locator("#panel-preview output").first()).toContainText(
    "3,919.98",
  );
  await demo.capture(
    page,
    "mortgage-updated",
    "Live outputs recalculated after updating principal to $450,000 and term to 15 years.",
  );

  await narrator.speakDuring(page, NARRATION.values, async () => {
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="values"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-values table")).toBeVisible();
  });
  await demo.capture(
    page,
    "mortgage-values",
    "Values tab showing typed params, formulas, and formatted outputs.",
  );

  await narrator.speakDuring(page, NARRATION.graph, async () => {
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="graph"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-graph .flow")).toBeVisible();
  });
  await demo.capture(
    page,
    "mortgage-graph",
    "Dependency graph showing topological evaluation order and Mermaid diagram.",
  );

  await narrator.speakDuring(page, NARRATION.changes, async () => {
    await demoClick(
      page,
      page.locator('#panel-tabs button[data-tab="changes"]'),
      paced,
      450,
    );
    await expect(page.locator("#panel-changes ol.changes li").first()).toBeVisible();
  });
  await demo.capture(
    page,
    "mortgage-changes",
    "Batched change log showing exactly which nodes recalculated on each edit.",
  );

  await showOutroSplash(page, narrator);
});
