/** Opens the game in a headless Chrome for play-tests and screenshots. */
import puppeteer, { type Page } from 'puppeteer-core';
import { mkdirSync } from 'node:fs';

export async function open(url: string, w = 1280, h = 720): Promise<{ page: Page; errors: string[]; close: () => Promise<void> }> {
  mkdirSync('.shots', { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--allow-file-access-from-files'],
    defaultViewport: { width: w, height: h }, protocolTimeout: 600_000,
  });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String((e as Error).stack ?? e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  return { page, errors, close: () => browser.close() };
}
