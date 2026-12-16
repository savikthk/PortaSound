import { test, expect } from "@playwright/test";

const shop = process.env.SHOP_URL || "http://127.0.0.1:3000";
test.use({
  baseURL: shop,
  reducedMotion: "reduce",
  launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
});

test("PortaSound виден в шапке, подвале и кабинете продавца", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/^PortaSound/);
  await expect(page.locator(".logo")).toHaveText(["PortaSound", "PortaSound"]);
  await expect(page.locator(".shop")).toHaveAttribute("data-tone", "day");
  for (const width of [
    320, 359, 360, 375, 390, 430, 760, 768, 970, 971, 1024, 1440,
  ]) {
    await page.setViewportSize({ width, height: 800 });
    const [brand, nav, tools] = await page
      .locator("header > *")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().toJSON()),
      );
    expect(brand.right, "Логотип при ширине " + width).toBeLessThan(nav.left);
    expect(nav.right, "Меню при ширине " + width).toBeLessThan(tools.left);
    expect(tools.right).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto("/admin");
  await expect(page).toHaveTitle("PortaSound · Кабинет продавца");
  await expect(page.getByRole("link", { name: /PortaSound/ })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Подключитесь через SSH" }),
  ).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test("Переименование сохраняет корзину и оформление", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".shop")).toHaveAttribute("data-tone", "day");
  const lines = [
    { sku: "YUKI-PEARL", quantity: 2, expected_unit_price_kopecks: 1499000 },
  ];
  await page.evaluate((cart) => {
    localStorage.removeItem("portasound-cart");
    localStorage.setItem("takt-cart", JSON.stringify(cart));
    localStorage.setItem("takt-palette", "lacquer");
  }, lines);
  await page.reload();
  await expect(page.locator(".shop")).toHaveAttribute("data-tone", "lacquer");
  await expect(page.locator(".tools b")).toHaveText("2");
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("portasound-cart")),
    ),
  ).toEqual(lines);
  expect(
    await page.evaluate(() => localStorage.getItem("portasound-palette")),
  ).toBe("lacquer");
  await page.getByRole("button", { name: "Корзина", exact: true }).click();
  await expect(page.locator(".shop > dialog")).toContainText("Nami Yuki");
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page.locator(".tools b")).toHaveText("0");
  await page.reload();
  await expect(page.locator(".shop")).toHaveAttribute("data-tone", "lacquer");
  await expect(page.locator(".tools b")).toHaveText("0");
});
