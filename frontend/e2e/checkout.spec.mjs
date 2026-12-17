import { test, expect } from "@playwright/test";

test.use({
  baseURL: process.env.SHOP_URL || "http://127.0.0.1:3000",
  launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  reducedMotion: "reduce",
});
for (const courier of [true, false]) {
  test(
    courier
      ? "Курьер и адрес на телефоне"
      : "Самовывоз без адреса после смены способа",
    async ({ page }) => {
      await page.setViewportSize(
        courier ? { width: 390, height: 844 } : { width: 1280, height: 850 },
      );
      const button = (name) => page.getByRole("button", { name, exact: true });
      let body;
      await page.route("**/api/v1/orders", async (route) => {
        body = route.request().postDataJSON();
        await route.fulfill({
          status: 201,
          json: { id: "12345678", total_kopecks: 1499000, status: "new" },
        });
      });
      await page.goto("/");
      await page
        .locator(".product-card")
        .filter({ hasText: "Nami Yuki" })
        .locator(".open-product")
        .click();
      await button(/^Добавить в корзину/).click();
      await button("Перейти к оформлению").click();
      await page.getByLabel("Имя", { exact: true }).fill("Тест");
      await page.getByLabel("Телефон", { exact: true }).fill("89000000000");
      await button("Курьер").click();
      await button("Оформить заказ").click();
      expect(body).toBeUndefined();
      await page.getByLabel("Город", { exact: true }).fill("Москва");
      await page.getByLabel("Адрес", { exact: true }).fill("Тестовая 7");
      await button("Изменить корзину").click();
      await button("Перейти к оформлению").click();
      if (!courier) await button("Самовывоз").click();
      await button("Оформить заказ").click();
      await expect(page.getByText("Заказ № 12345678 принят")).toBeVisible();
      expect(body.delivery).toBe(courier ? "courier" : "pickup");
      expect(body.address).toBe(courier ? "Тестовая 7" : undefined);
      expect(body.city).toBe(courier ? "Москва" : undefined);
      expect(body.phone).toBe("+79000000000");
      expect(
        await page.evaluate(() => JSON.stringify(localStorage)),
      ).not.toContain("Тестовая");
    },
  );
}
