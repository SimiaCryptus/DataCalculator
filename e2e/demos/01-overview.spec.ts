import { expect, test } from '@playwright/test';
import { defineEpisode, demoClick, installDemoCursor } from '../fixtures/demoHarness.ts';

defineEpisode(
  test,
  {
    slug: '01-overview',
    title: 'DataCalculator Workbook Overview',
    narrationLines: [
      'DataCalculator is a typed, relational, reactive workbook that runs 100% locally in your browser.',
      'Edit named inputs, sheets, and pure formulas on the left, while forms, tables, and dependency graphs stay in sync on the right.',
      'Inspect live computed values, constraint checks, and the full dependency graph from one unified model.',
    ],
  },
  async ({ page, demo, narrator, appUrl }) => {
    await page.goto(appUrl, { waitUntil: 'networkidle' });
    await installDemoCursor(page);

    demo.startSection('Inspect Workbook & Live Preview');
    await expect(page.locator('#example')).toBeVisible();
    await expect(page.locator('#editors')).toBeVisible();
    await expect(page.locator('#panels')).toBeVisible();
    await narrator.say(
      page,
      'DataCalculator is a typed, relational, reactive workbook that runs 100% locally in your browser.',
    );
    await demo.capture(page, '01-workbench-preview', 'DataCalculator workbench and live preview');
    demo.endSection('passed');

    demo.startSection('Explore Values & Dependency Graph');
    await narrator.say(
      page,
      'Edit named inputs, sheets, and pure formulas on the left, while forms, tables, and dependency graphs stay in sync on the right.',
    );
    await demoClick(page, page.locator('#panel-tabs button[data-tab="values"]'));
    await demo.capture(page, '02-values-view', 'Computed workbook values view');

    await demoClick(page, page.locator('#panel-tabs button[data-tab="graph"]'));
    await narrator.say(
      page,
      'Inspect live computed values, constraint checks, and the full dependency graph from one unified model.',
    );
    await demo.capture(page, '03-dependency-graph', 'Reactive dependency graph view');
    demo.endSection('passed');
  },
);
