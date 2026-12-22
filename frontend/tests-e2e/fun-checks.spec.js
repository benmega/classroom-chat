import { test, expect } from './support/mockBackend.js';

test.describe('Fun Features and Personality Guardrails', () => {
  test.beforeEach(async ({ page, backend }) => {
    await backend.mockSession({ id: 1, username: 'student1', role: 'student', is_admin: false, duck_balance: 10 });
    await backend.mockLayout();
    await backend.mockChat();

    await page.goto('/chat');
    await expect(page.getByTestId('feed-container')).toBeVisible();
  });

  test('Admin page should show fun Gandalf Access Denied message', async ({ page }) => {
    await page.goto('/admin');
    
    const heading = page.locator('h1');
    await expect(heading).toHaveText('YOU SHALL NOT PASS! 🧙‍♂️');
    
    const description = page.locator('p');
    await expect(description).toContainText('flame of Udûn');
  });
});
