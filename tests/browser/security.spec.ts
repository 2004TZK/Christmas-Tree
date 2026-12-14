import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Use the deployed policy for both the page and its WebAssembly worker.
const policy = readFileSync('scripts/replace-rtc.sh', 'utf8');
const headers = Object.fromEntries(Array.from(
  policy.matchAll(/^\s*add_header ([\w-]+) (?:"([^"]+)"|(\S+)) always;/gm),
  ([, name, quoted, plain]) => [name.toLowerCase(), quoted ?? plain],
));

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test('production headers allow local photos, postcards and gesture inference', async ({ page }) => {
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).not.toContain("'unsafe-eval'");
  expect(headers['permissions-policy']).toContain('camera=(self)');
  const violations: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error' && /content security policy/i.test(msg.text())) violations.push(msg.text());
  });
  await page.route('**/?renderer=2d', route =>
    route.fulfill({ path: 'dist/index.html', contentType: 'text/html', headers }));
  await page.route('**/assets/landmarker.worker-*.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
  });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      const stream = canvas.captureStream(15);
      const timer = setInterval(() => {
        if (stream.active) context.fillRect(0, 0, 300, 150);
        else clearInterval(timer);
      }, 65);
      return stream;
    };
  });
  await page.goto('/?renderer=2d');
  const picker = page.waitForEvent('filechooser');
  await page.locator('#make').click();
  await (await picker).setFiles('tests/fixtures/photo1-landscape.jpg');
  await page.locator('#done').click();
  await page.locator('#settings').click();
  await page.locator('#editGreeting').click();
  const greeting = '<b>圣诞快乐</b>';
  await page.locator('#message').fill(greeting);
  await page.locator('#applyGreeting').click();
  await expect(page.locator('#greeting')).toHaveText(greeting);
  await expect(page.locator('#greeting *')).toHaveCount(0);
  await page.locator('#export').click();
  await expect.poll(() => page.locator('#preview img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(720);
  await page.locator('#closeCard').click();
  await page.locator('#gestureMenu').click();
  await page.locator('#enableGesture').click();
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-state', 'RUNNING', { timeout: 25000 });
  await expect(page.locator('#app')).toHaveAttribute('data-gesture-pose', 'UNKNOWN');
  await page.locator('#gestureMenu').click();
  expect(violations).toEqual([]);
});
