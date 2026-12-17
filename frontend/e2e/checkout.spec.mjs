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

test("Поиск дома и сброс тарифов при смене адреса", async ({ page }) => {
  const house = { city: "г Москва", value: "г Москва, ул Тестовая, д 7" };
  const queries = [];
  await page.route("**/api/v1/delivery", (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  await page.route("**/api/v1/delivery/*", (route) => {
    queries.push(route.request().postDataJSON());
    return route.fulfill({
      json: route.request().url().endsWith("/suggest")
        ? [house]
        : [
            { name: "СДЭК", kopecks: 55125, min: 2, max: 4 },
            { name: "Яндекс Доставка", kopecks: 79900 },
          ],
    });
  });
  await page.goto("/");
  await page
    .locator(".product-card")
    .filter({ hasText: "Nami Yuki" })
    .locator(".open-product")
    .click();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click(/^Добавить в корзину/);
  await click("Перейти к оформлению");
  await click("Курьер");
  await page.getByLabel("Город", { exact: true }).fill("Москва");
  const street = page.getByLabel("Адрес", { exact: true });
  await street.fill("Тестовая 7");
  await page.getByLabel("Квартира, подъезд, этаж").fill("кв 25");
  await click("Найти дом");
  await click(house.value);
  await expect(page.getByText("СДЭК · 2–4 дн.")).toBeVisible();
  await expect(page.getByText("Яндекс Доставка")).toBeVisible();
  await expect(street).toHaveValue("ул Тестовая, д 7");
  expect(queries).toEqual([
    { query: "Москва, Тестовая 7" },
    { query: house.value },
  ]);
  await street.fill("Другой дом");
  await expect(page.getByText("Яндекс Доставка")).toHaveCount(0);
});
