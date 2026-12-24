import { expect, test } from '@playwright/test';

test.describe('sYnTools core shell & navigation', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('loads homepage with sYnTools branding, tool cards, and zero page errors', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.goto('/');

    await expect(page).toHaveTitle(/sYnTools/i);
    await expect(page.locator('.hero-wrapper')).toContainText('sYnTools');
    await expect(page.locator('.it-tool-link').first()).toBeVisible();
    expect(await page.locator('.it-tool-link').count()).toBeGreaterThan(0);

    // Sidebar footer displays CalVer version and 7-char commit SHA link
    const footer = page.locator('.n-layout-sider .footer');
    await expect(footer).toBeVisible();
    const versionLink = footer.locator('a[href="https://github.com/sYnVerse/sYnTools/tree/sYn-local-config"]');
    await expect(versionLink).toHaveText(/^\s*v\d+\.\d+\.\d+\s*$/);
    const shaLink = footer.locator('a[href^="https://github.com/sYnVerse/sYnTools/commit/"]');
    await expect(shaLink).toHaveText(/^\s*[0-9a-f]{7}\s*$/i);
    const shaText = (await shaLink.textContent())?.trim();
    await expect(shaLink).toHaveAttribute('href', `https://github.com/sYnVerse/sYnTools/commit/${shaText}`);

    expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);
  });

  test('sets __SYNTOOLS_BOOTED__ and dismisses the splash screen cleanly', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.goto('/');

    await expect(page.locator('.hero-wrapper')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const win = window as unknown as {
            __SYNTOOLS_BOOTED__?: boolean;
            __VPSS__?: { hidden?: boolean; getElement?: () => Element | null };
          };
          const splashEl = win.__VPSS__?.getElement?.() ?? null;
          return {
            booted: Boolean(win.__SYNTOOLS_BOOTED__),
            splashHidden: win.__VPSS__ ? Boolean(win.__VPSS__.hidden) || !splashEl : true,
          };
        }),
      )
      .toEqual({ booted: true, splashHidden: true });

    expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);
  });

  test('supports sidebar category toggle, collapse/expand, and tool route navigation', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.goto('/');

    const sider = page.locator('.n-layout-sider');
    const firstCategory = sider.locator('.category-container').first();
    const firstCategoryButton = firstCategory.locator('.category-button');
    const firstMenuContainer = firstCategory.locator('.menu-container');

    // Categories render collapsed by default
    await expect(firstCategoryButton).toBeVisible();
    await expect(firstMenuContainer).toHaveClass(/\bcollapsed\b/);

    // Expand category and verify tool link renders
    await firstCategoryButton.click();
    await expect(firstMenuContainer).not.toHaveClass(/\bcollapsed\b/);
    const firstToolLink = firstMenuContainer.locator('a').first();
    await expect(firstToolLink).toBeVisible();

    // Navigate to a tool via the sidebar, then return home
    const targetHref = await firstToolLink.getAttribute('href');
    expect(targetHref).toBeTruthy();
    await firstToolLink.click();
    await expect(page).not.toHaveURL(/\/$/);

    await page.goto('/');
    await expect(page.locator('.it-tool-link').first()).toBeVisible();

    // Collapse the category again
    await expect(firstCategoryButton).toBeVisible();
    const isCollapsedAfterReload = await firstMenuContainer.evaluate((el) => el.classList.contains('collapsed'));
    if (isCollapsedAfterReload) {
      await firstCategoryButton.click();
      await expect(firstMenuContainer).not.toHaveClass(/\bcollapsed\b/);
    }
    await firstCategoryButton.click();
    await expect(firstMenuContainer).toHaveClass(/\bcollapsed\b/);

    // Collapse and expand the sidebar itself
    const toggleMenuButton = page.getByRole('button', { name: 'Toggle menu', exact: true });
    await expect(sider).not.toHaveClass(/\bn-layout-sider--collapsed\b/);

    await toggleMenuButton.click();
    await expect(sider).toHaveClass(/\bn-layout-sider--collapsed\b/);

    await toggleMenuButton.click();
    await expect(sider).not.toHaveClass(/\bn-layout-sider--collapsed\b/);

    expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);
  });

  test('renders core navbar controls without UI Lib and navigates to About', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.goto('/');

    const navbar = page.locator('.navbar');
    await expect(navbar).toBeVisible();

    // Ensure removed "UI Lib" button is absent from the navbar
    await expect(navbar.getByRole('link', { name: /ui\s*lib/i })).toHaveCount(0);
    await expect(navbar.getByRole('button', { name: /ui\s*lib/i })).toHaveCount(0);

    // Search / command palette: open, query, verify results, close with Escape
    await navbar.getByRole('button', { name: /search/i }).click();
    const searchInput = page.getByPlaceholder('Type to search a tool or a command...');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('json');
    await expect(page.locator('.palette-modal').getByText(/json/i).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(searchInput).toBeHidden();

    // Theme switcher dropdown responds cleanly
    await navbar.getByRole('button', { name: 'Toggle dark/light mode', exact: true }).click();
    const themeMenu = page.locator('.n-dropdown-menu');
    await expect(themeMenu).toBeVisible();
    await expect(themeMenu.getByText('Light', { exact: true })).toBeVisible();
    await expect(themeMenu.getByText('Dark', { exact: true })).toBeVisible();
    await themeMenu.getByText('Light', { exact: true }).click();
    await expect(themeMenu).toBeHidden();

    // About route renders sYnTools About content
    await navbar.getByRole('link', { name: 'About', exact: true }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page).toHaveTitle(/About \| sYnTools/i);
    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveCount(1);
    await expect(canonical).toHaveAttribute('href', 'https://tools.christran.io/about');
    const description = page.locator('meta[name="description"]');
    await expect(description).toHaveCount(1);
    await expect(description).toHaveAttribute('content', /\S+/);
    await expect(page.getByRole('heading', { name: 'sYnTools', level: 1 })).toBeVisible();

    expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);
  });

  test('keeps all sidebar categories collapsed on / even with stale localStorage state', async ({ page }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    await page.addInitScript(() => {
      localStorage.setItem('menu-tool-option:collapsed-categories', JSON.stringify({ Crypto: false }));
    });

    await page.goto('/');

    const sider = page.locator('.n-layout-sider');
    await expect(sider.locator('.category-container .category-button').first()).toBeVisible();
    const menuContainers = sider.locator('.category-container .menu-container');
    const count = await menuContainers.count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i += 1) {
      await expect(menuContainers.nth(i)).toHaveClass(/\bcollapsed\b/);
    }

    expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);
  });
});
