import { test, expect } from "@playwright/test";

test.use({
  baseURL: process.env.SHOP_URL || "http://127.0.0.1:3000",
  launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  hasTouch: true,
  viewport: { width: 390, height: 844 },
  reducedMotion: "reduce",
});

test("Выбор начертания сохраняется отдельно от цвета", async ({ page }) => {
  await page.goto("/");
  const shop = page.locator(".shop");
  await expect(shop).toHaveAttribute("data-face", "signature");
  const button = page.getByRole("button", { name: "Цветовая тема и шрифт" });
  for (const [style, font] of [
    ["signature", "Comforter"],
    ["pen", "Marck Script"],
    ["editorial", "Cormorant Garamond"],
    ["studio", "Unbounded"],
  ]) {
    await button.tap();
    await page.getByRole("button", { name: "Шрифт", exact: true }).tap();
    await page.locator('[data-type="' + style + '"]').tap();
    await expect(shop).toHaveAttribute("data-face", style);
    await expect(shop).toHaveAttribute("data-tone", "day");
    await expect(page.locator("#catalog-title")).toHaveCSS(
      "font-family",
      new RegExp(font),
    );
    await page.evaluate(() => document.fonts.ready);
    const loaded = await page.evaluate(
      (name) =>
        Array.from(document.fonts).filter(
          (face) =>
            face.family.replace(/["']/g, "") === name &&
            face.status === "loaded",
        ).length,
      font,
    );
    expect(loaded).toBeGreaterThanOrEqual(2);
  }
  await page.reload();
  await expect(shop).toHaveAttribute("data-face", "studio");
  await expect(shop).toHaveAttribute("data-tone", "day");
});

test("Поиск разъёмов, подробности и прямая примерка из каталога", async ({
  page,
}) => {
  await page.goto("/");
  const search = page.getByRole("searchbox");
  await search.fill("mmcx");
  await page.getByRole("button", { name: "Наушники", exact: true }).tap();
  const items = page.locator(".product-card");
  await expect(items).toHaveCount(2);
  await expect(page.locator("#catalog-title sup")).toHaveText("2");
  await search.fill("2 pin");
  await expect(items).toHaveCount(2);
  const kiri = items.filter({ hasText: "Nami Kiri" });
  await kiri.locator(".open-product").tap();
  await expect(page.locator(".shop > dialog")).toBeVisible();
  await page.getByRole("button", { name: "Закрыть", exact: true }).tap();
  await kiri.locator(".quick-fit").tap();
  await expect(
    page.locator('.config [aria-pressed=true][aria-label="Nami Kiri"]'),
  ).toBeVisible();
  await page.getByRole("button", { name: "Кабели", exact: true }).tap();
  await search.fill("MMCX 4.4 мм");
  await expect(items).toHaveCount(3);
  await expect(items.filter({ hasText: "Ito Aka" })).toContainText("4 190 ₽");
  await page
    .getByRole("button", { name: "Примерить в 3D Ito Aka", exact: true })
    .tap();
  await expect(
    page.locator('.config [aria-pressed=true][aria-label="Ito Aka"]'),
  ).toBeVisible();
  await expect(page.locator(".junctions strong")).toHaveText("MMCX");
  await expect(page.locator(".junctions [aria-pressed=true]")).toHaveText(
    "4,4 мм",
  );
  await search.fill("неттакоймодели");
  await expect(items).toHaveCount(0);
  await page.getByRole("button", { name: "Сбросить фильтры" }).tap();
  await expect(items).toHaveCount(11);
});
