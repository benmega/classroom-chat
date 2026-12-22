import { test, expect, devices } from '@playwright/test';

test.use({ ...devices['Pixel 5'] });

const SCREENSHOTS = 'test-results/screenshots';

// A page that lost the session answers with the login form instead of its own content.
async function shoot(page, url, name) {
  await page.goto(url);
  await page.waitForTimeout(2000);
  await expect(page).not.toHaveURL(/\/login/);
  await page.screenshot({ path: `${SCREENSHOTS}/${name}.png`, fullPage: true });
}

test('take admin mobile screenshots', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/api/dev-login?role=admin');
  await page.waitForURL('**/admin/dashboard');

  await shoot(page, 'http://localhost:5173/', 'mobile_admin_dashboard');
  await shoot(page, 'http://localhost:5173/profile', 'mobile_admin_profile');
  await shoot(page, 'http://localhost:5173/chat', 'mobile_admin_chat');
  await shoot(page, 'http://localhost:5173/projects', 'mobile_admin_projects');
});

test('take parent mobile screenshots', async ({ page }) => {
  test.setTimeout(60000);
  await page.context().clearCookies();

  await page.goto('http://localhost:5173/login');
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${SCREENSHOTS}/mobile_login_page.png`, fullPage: true });

  // The account scripts/seed_e2e_users.py creates
  await page.getByPlaceholder(/username/i).fill('test_parent');
  await page.getByPlaceholder(/password/i).fill('password');
  await page.getByRole('button', { name: /login|sign in/i }).click();
  await page.waitForURL('**/parent/dashboard');
  await page.screenshot({ path: `${SCREENSHOTS}/mobile_parent_dashboard.png`, fullPage: true });

  await shoot(page, 'http://localhost:5173/chat', 'mobile_parent_chat');
});
