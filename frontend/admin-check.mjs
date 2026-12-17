// Run only through make test-admin against the disposable storefront.
import { chromium, expect } from "@playwright/test";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const account = "http://127.0.0.1:3100";
const store = "http://127.0.0.1:13000";
const seed = readFileSync(0, "utf8").trim();
assert.ok(/^[A-Z2-7]{32}$/.test(seed), "Invalid test account");
function otp() {
  const bits = [...seed]
    .map((c) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        .indexOf(c)
        .toString(2)
        .padStart(5, "0"),
    )
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const tick = Buffer.alloc(8);
  tick.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = createHmac("sha1", key).update(tick).digest();
  return String(
    (hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff) % 1000000,
  ).padStart(6, "0");
}
for (const origin of [store, "http://127.0.0.1:18080"]) {
  assert.equal((await fetch(origin + "/api/v1/admin/session")).status, 404);
  assert.equal((await fetch(origin + "/api/v1/admin/orders")).status, 404);
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  });
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(account + "/admin");
  const code = otp();
  await page.getByLabel("Код из приложения").fill(code);
  await button("Войти").click();
  await button("Товары").click();
  await expect(button("Изменить Nami Yuki")).toBeVisible();
  const replay = await fetch(account + "/api/v1/admin/session", {
    method: "POST",
    headers: { origin: account, "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  assert.equal(replay.status, 401);
  if (process.env.ADMIN_PREVIEW)
    await page.screenshot({ path: process.env.ADMIN_PREVIEW });
  if (process.env.ADMIN_MOBILE_PREVIEW) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.ADMIN_MOBILE_PREVIEW });
    await page.setViewportSize({ width: 1280, height: 850 });
  }
  await button("Добавить товар").click();
  for (const [name, value] of Object.entries({
    Бренд: "Test",
    Модель: "Bud",
    "Адрес модели": "test-bud",
    Артикул: "BUD-1",
    "Название варианта": "Белый",
    "Цена, ₽": "999,90",
    "Начальный остаток, шт.": "0",
  })) {
    await page.getByLabel(name, { exact: true }).fill(value);
  }
  await page.locator('input[type="file"]').setInputFiles("docs/mobile.jpg");
  await button("Сохранить товар").click();
  await expect(button("Изменить Test Bud")).toBeVisible();
  const response = await fetch(store + "/api/v1/products/test-bud");
  assert.equal(response.status, 200);
  const product = await response.json();
  assert.equal(product.variants[0].price_kopecks, 99990);
  assert.ok(product.photo);
  const picture = await fetch(store + product.photo);
  assert.equal(picture.headers.get("content-type"), "image/jpeg");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v1/admin/cny", (route) =>
    route.fulfill({ status: 503, json: { error: "rate_unavailable" } }),
  );
  await button("Закупки").click();
  await page.getByLabel("Товар и вариант").selectOption("BUD-1");
  await page.getByLabel("Валюта и курс").selectOption("manual");
  await page.getByLabel("Рублей за 1 ¥").fill("12,5");
  await page.getByLabel("Цена за штуку, ¥").fill("40");
  await page.getByLabel("Количество, шт.").fill("2");
  await page.getByLabel("Расходы на партию, ₽").fill("80");
  await expect(page.getByText(/^540\s*₽$/)).toBeVisible();
  await button("Принять на склад").click();
  await expect(page.getByText(/Закупка BUD-1 записана/)).toBeVisible();
  await expect(page.getByText(/540\s*₽ за шт/)).toBeVisible();
  const order = await fetch(store + "/api/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify({
      name: "Тест",
      phone: "+79000000000",
      delivery: "pickup",
      items: [
        { sku: "BUD-1", quantity: 1, expected_unit_price_kopecks: 99990 },
      ],
    }),
  });
  assert.equal(order.status, 201);
  await button("Заказы").click();
  await button("Завершить").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Завершить", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("Аналитика").click();
  await button("7 дней").click();
  await expect(page.getByText("Валовая прибыль")).toBeVisible();
  await expect(page.getByText(/^459,90\s*₽$/)).toBeVisible();
  await expect(page.getByText(/^1\s*080\s*₽$/)).toBeVisible();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  const downloading = page.waitForEvent("download");
  await button("Скачать CSV ↓").click();
  assert.match((await downloading).suggestedFilename(), /^PortaSound-.*\.csv$/);
  await button("Товары").click();
  await button("Изменить Test Bud").click();
  await page.getByLabel("Показывать на витрине").uncheck();
  await button("Сохранить товар").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.equal((await fetch(store + product.photo)).status, 404);
  await button("Журнал").click();
  await expect(
    page.getByText("Сохранение товара", { exact: false }).first(),
  ).toBeVisible();
  await button("Выйти").click();
  await expect(page.getByLabel("Код из приложения")).toBeVisible();
  console.log(
    "SSH, TOTP, catalog, purchases, sale, profit, CSV, photo visibility, audit and logout passed.",
  );
} finally {
  await browser.close();
}
