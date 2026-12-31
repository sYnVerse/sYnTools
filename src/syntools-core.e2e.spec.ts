import { expect, test } from '@playwright/test';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

interface WebManifest {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  icons?: Array<{ src: string; sizes: string; type?: string; purpose?: string }>;
  screenshots?: Array<{ src: string; sizes: string; type?: string; form_factor?: string; label?: string }>;
}

function readPngDimensions(bytes: Buffer): { width: number; height: number } {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(24);
  expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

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

  test('serves valid built manifest.webmanifest with id, scope, icons, wide/narrow screenshots, and active SW', async ({
    page,
    request,
  }) => {
    const pageErrors: Error[] = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });

    const manifestResponse = await request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as WebManifest;

    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('sYnTools');
    expect(manifest.short_name).toBe('sYnTools');
    expect(manifest.scope).toBe('./');
    expect(manifest.start_url).toBe('./?utm_source=pwa&utm_medium=pwa');
    expect(manifest.display).toBe('standalone');

    const icons = manifest.icons ?? [];
    expect(icons.some((icon) => icon.sizes === '192x192')).toBe(true);
    expect(icons.some((icon) => icon.sizes === '512x512' && !icon.purpose)).toBe(true);
    expect(icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable')).toBe(true);

    for (const icon of icons) {
      const iconPath = icon.src.replace(/^\.\//, '/');
      const iconResponse = await request.get(iconPath);
      expect(iconResponse.status(), `icon ${icon.src}`).toBe(200);
      const { width, height } = readPngDimensions(await iconResponse.body());
      expect(`${width}x${height}`, `icon ${icon.src} dimensions`).toBe(icon.sizes);
    }

    const screenshots = manifest.screenshots ?? [];
    expect(screenshots.some((shot) => shot.form_factor === 'wide')).toBe(true);
    expect(screenshots.some((shot) => shot.form_factor === 'narrow')).toBe(true);

    for (const shot of screenshots) {
      expect(shot.type, `screenshot ${shot.src} type`).toBe('image/png');
      const shotPath = shot.src.replace(/^\.\//, '/');
      const shotResponse = await request.get(shotPath);
      expect(shotResponse.status(), `screenshot ${shot.src}`).toBe(200);
      expect(shotResponse.headers()['content-type']).toContain('image/png');
      const { width, height } = readPngDimensions(await shotResponse.body());
      expect(`${width}x${height}`, `screenshot ${shot.src} dimensions`).toBe(shot.sizes);
      const maxDim = Math.max(width, height);
      const minDim = Math.min(width, height);
      expect(minDim, `screenshot ${shot.src} min dimension`).toBeGreaterThanOrEqual(320);
      expect(maxDim / minDim, `screenshot ${shot.src} aspect ratio`).toBeLessThanOrEqual(2.3);
    }

    const swResponse = await request.get('/sw.js');
    expect(swResponse.status()).toBe(200);

    await page.goto('/');
    await expect(page.locator('.hero-wrapper')).toBeVisible();
    const swStatus = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return {
        scope: registration.scope,
        activeState: registration.active?.state ?? null,
        scriptURL: registration.active?.scriptURL ?? null,
      };
    });
    expect(swStatus.activeState).toBe('activated');
    expect(swStatus.scriptURL).toMatch(/\/sw\.js$/);
    expect(swStatus.scope).toMatch(/\/$/);
    expect(pageErrors, `Unexpected page errors: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([]);
  });
});
