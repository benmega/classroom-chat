import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

test.use({
  viewport: { width: 1440, height: 900 },
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36',
});

test.describe('Desktop UI Audit', () => {
  const screenshotsDir = path.resolve('..', 'issues', 'screenshots');
  
  test.beforeAll(() => {
    if (!fs.existsSync(screenshotsDir)) {
      fs.mkdirSync(screenshotsDir, { recursive: true });
    }
  });

  test('Navigate admin portal and capture desktop screenshots', async ({ page }) => {
    page.on('console', msg => console.log(`BROWSER CONSOLE: [${msg.type()}] ${msg.text()}`));
    page.on('pageerror', err => console.log(`BROWSER ERROR: ${err.message}`));

    console.log('1. Navigating to dev-login as admin...');
    await page.goto('/api/dev-login?role=admin');
    
    console.log('2. Waiting for redirection to dashboard...');
    await page.waitForURL('**/admin/dashboard', { timeout: 15000 });
    
    await page.waitForTimeout(2000);
    await expect(page.locator('#root')).not.toBeEmpty();

    const dashboardPath = path.join(screenshotsDir, 'desktop_dashboard_audit.png');
    console.log(`4. Capturing dashboard screenshot to: ${dashboardPath}`);
    await page.screenshot({ path: dashboardPath, fullPage: true });

    console.log('5. Clicking on the chat link...');
    const chatLink = page.locator('a:visible[href="/chat"], a:visible[href="/channels"]').first();
    await expect(chatLink).toBeVisible();
    await chatLink.click();
    await page.waitForURL(/\/(chat|channels)/);
    await page.waitForTimeout(3000);
    const chatPath = path.join(screenshotsDir, 'desktop_chat_audit.png');
    console.log(`6. Capturing chat screenshot to: ${chatPath}`);
    await page.screenshot({ path: chatPath, fullPage: true });

    console.log('7. Navigating to profile page...');
    await page.goto('http://localhost:5173/profile');
    await page.waitForTimeout(3000);
    const profilePath = path.join(screenshotsDir, 'desktop_profile_audit.png');
    console.log(`8. Capturing profile screenshot to: ${profilePath}`);
    await page.screenshot({ path: profilePath, fullPage: true });
    await expect(page).toHaveURL(/\/profile/);
  });
});
