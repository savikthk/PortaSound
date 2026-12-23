import { test, expect } from "@playwright/test";

test.use({
  baseURL: process.env.SHOP_URL || "http://127.0.0.1:3000",
  launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  reducedMotion: "reduce",
});
for (const width of [390, 1440]) {
  test(
    "Количество, сумма и сохранение корзины · " + width + " px",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const badge = page.locator(".tools b");
      const cart = page.getByRole("dialog", { name: "Корзина" });
      const minus = button("Уменьшить количество YUKI-PEARL");
      async function check(quantity, amount) {
        await expect(badge).toHaveText(String(quantity));
        await expect(cart.getByText("Nami Yuki", { exact: true })).toHaveCount(
          1,
        );
        await expect(
          cart.getByRole("button", { name: /^Удалить$/ }),
        ).toHaveCount(1);
        await expect(minus.locator("..").locator("span")).toHaveText(
          String(quantity),
        );
        await expect(
          cart
            .getByText("Nami Yuki", { exact: true })
            .locator("..")
            .locator("strong")
            .last(),
        ).toHaveText(amount);
        await expect(
          cart
            .getByText("Итого", { exact: true })
            .locator("..")
            .locator("strong"),
        ).toHaveText(amount);
      }
      await page.goto("/");
      await expect(badge).toHaveText("0");
      await page
        .locator(".product-card")
        .filter({ hasText: "Nami Yuki" })
        .locator(".open-product")
        .click();
      await button(/^Добавить в корзину/).click();
      await check(1, "14 990 ₽");
      await button("Увеличить количество YUKI-PEARL").click();
      await check(2, "29 980 ₽");
      await page.reload();
      await expect(badge).toHaveText("2");
      await button("Корзина").click();
      await check(2, "29 980 ₽");
      await minus.click();
      await check(1, "14 990 ₽");
      await expect(minus).toBeDisabled();
      await button("Удалить").click();
      await expect(cart.getByText("В корзине пока нет товаров.")).toBeVisible();
      await expect(badge).toHaveText("0");
      await page.reload();
      await button("Корзина").click();
      await expect(cart.getByText("В корзине пока нет товаров.")).toBeVisible();
      await expect(badge).toHaveText("0");
    },
  );
}
