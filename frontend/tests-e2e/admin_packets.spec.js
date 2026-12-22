import { test, expect } from '@playwright/test';

test.describe('Admin Packets Adjustment', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/api/dev-login?role=admin');
    
    await page.waitForURL('**/admin/dashboard', { timeout: 15000 });

    await page.goto('/admin/users');
  });

  test('should adjust packets for a user positively and negatively', async ({ page }) => {
    await expect(page.locator('.users-table')).toBeVisible({ timeout: 15000 });

    const studentRow = page.locator('tr:has(.user-role-badge.student)').first();
    await expect(studentRow).toBeVisible();

    await studentRow.click();
    await page.waitForURL('**/admin/users/*', { timeout: 15000 });

    const balance = page.locator('.economy-row-card:has-text("Packets") .econ-balance');
    const initialPacketsText = (await balance.innerText()).replace(/,/g, '').trim();
    expect(initialPacketsText).toMatch(/^-?\d+(\.\d+)?$/);
    const initialPackets = Number(initialPacketsText);

    const packetsForm = page.locator('form:has-text("Packets")');
    await expect(packetsForm).toBeVisible();

    const formatExpected = (val) =>
      Number(val || 0).toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 });

    // The student is shared with every other run on the dev database: undo what was applied.
    let applied = 0;
    const adjust = async (amount) => {
      await packetsForm.locator('input[name="amount"]').fill(String(amount));
      await packetsForm.locator('button[type="submit"]').click();
      applied += amount;
    };

    try {
      await adjust(5);
      await expect(balance).toHaveText(formatExpected(initialPackets + 5));

      await adjust(-20);
      await expect(balance).toHaveText(formatExpected(initialPackets - 15));
    } finally {
      if (applied !== 0) {
        await adjust(-applied);
        await expect(balance).toHaveText(formatExpected(initialPackets));
      }
    }
  });
});
