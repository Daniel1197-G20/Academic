import assert from 'node:assert/strict';
import { chromium } from '/usr/local/lib/node_modules/@playwright/cli/node_modules/playwright-core/index.mjs';

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const results = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.goto('http://127.0.0.1:4179/nexa-review.html');
  await page.locator('.nexa-chat-shell').waitFor();

  for (const width of [360, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(80);
    const empty = await page.evaluate(() => {
      const composer = document.querySelector('.nexa-chat-composer').getBoundingClientRect();
      const nav = document.querySelector('.studora-mobile-nav-shell').getBoundingClientRect();
      const rect = (selector) => { const box = document.querySelector(selector).getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height }; };
      return {
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        chatHeight: document.querySelector('.nexa-chat-shell').getBoundingClientRect().height,
        composerAboveNavigation: composer.bottom <= nav.top + 1,
        composerVisible: composer.top >= 0 && composer.bottom <= innerHeight,
        welcomeVisible: Boolean(document.querySelector('.nexa-welcome')),
        boxes: Object.fromEntries(['.app-responsive-shell', 'header', '.responsive-scroll-area', '.route-transition', '.nexa-workspace', '.nexa-chat-shell', '.nexa-chat-workspace', '.nexa-chat-composer', '.studora-mobile-nav-shell'].map((selector) => [selector, rect(selector)])),
      };
    });
    console.log(`viewport ${width}`, empty);
    assert.equal(empty.overflow, false, `horizontal overflow at ${width}px`);
    assert.equal(empty.composerAboveNavigation, true, `composer overlaps bottom navigation at ${width}px`);
    assert.equal(empty.composerVisible, true, `composer is outside viewport at ${width}px`);
    assert.equal(empty.welcomeVisible, true, `welcome missing at ${width}px`);
    results.push({ width, ...empty });
  }

  await page.getByRole('button', { name: /Discussions/ }).click();
  await page.getByRole('button', { name: 'Quadratic equations' }).click();
  await page.getByText('A worked example', { exact: false }).waitFor();
  assert.equal(await page.locator('#nexa-history').isVisible(), false, 'history drawer should close after selection');
  const longConversation = await page.evaluate(() => {
    const messages = document.querySelector('.nexa-chat-messages');
    const composer = document.querySelector('.nexa-chat-composer').getBoundingClientRect();
    const nav = document.querySelector('.studora-mobile-nav-shell').getBoundingClientRect();
    messages.scrollTop = 0;
    return {
      independentScroll: messages.scrollHeight > messages.clientHeight,
      composerAboveNavigation: composer.bottom <= nav.top + 1,
      codeBlockVisible: Boolean(document.querySelector('.nexa-markdown pre')),
    };
  });
  assert.equal(longConversation.independentScroll, true, 'long conversation should scroll independently');
  assert.equal(longConversation.composerAboveNavigation, true);
  assert.equal(longConversation.codeBlockVisible, true);

  await page.getByRole('tab', { name: /Insights/ }).click();
  await page.getByRole('tab', { name: /Insights/ }).waitFor();
  await page.getByRole('tab', { name: /Chat/ }).click();
  await page.getByRole('button', { name: /New chat/i }).click();
  await page.getByLabel('Write a message to NEXA').fill('Explain the quadratic formula');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('status', { name: 'NEXA response pending' }).waitFor();
  await page.waitForTimeout(180);
  assert.equal(await page.getByRole('status', { name: 'NEXA response pending' }).count(), 1, 'dots remain before first stream token');
  await page.getByText('First, identify the key idea.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('status', { name: 'NEXA response pending' }).count(), 0, 'dots disappear once text begins');
  await page.getByText('Then connect it to your course material.', { exact: false }).waitFor();
  await page.waitForTimeout(80);
  assert.equal(await page.locator('.nexa-stream-cursor').count(), 0, 'cursor disappears after completion');
  assert.equal(await page.locator('.nexa-markdown pre').count(), 1, 'streamed code remains formatted');

  await page.getByLabel('Write a message to NEXA').focus();
  await page.setViewportSize({ width: 390, height: 500 });
  await page.waitForTimeout(120);
  const keyboardViewport = await page.evaluate(() => {
    const composer = document.querySelector('.nexa-chat-composer').getBoundingClientRect();
    return {
      shellHeight: getComputedStyle(document.querySelector('.app-responsive-shell')).height,
      composerBottom: composer.bottom,
      viewportHeight: innerHeight,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  assert.equal(keyboardViewport.overflow, false);
  assert.ok(keyboardViewport.composerBottom <= keyboardViewport.viewportHeight, 'composer stays visible after viewport shrinks');
  await page.getByLabel('Switch theme').click();
  assert.equal(await page.locator('.app-responsive-shell').evaluate((element) => element.classList.contains('dark')), true);
  results.push({ longConversation, keyboardViewport, darkTheme: 'switched' });
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
