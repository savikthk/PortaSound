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
    "Начальный остаток, шт.": "3",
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
  console.log("SSH, TOTP, catalog, photo visibility, audit and logout passed.");
} finally {
  await browser.close();
}
