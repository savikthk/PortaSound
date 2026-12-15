import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text().slice(0, 200));
});
page.setDefaultTimeout(7500);
const first = async () => {
  await page.goto(process.env.SHOP_URL || "http://127.0.0.1:3000", {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".hero");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(720);
};
const snap = (name) =>
  page.screenshot({ path: "../docs/" + name + ".jpg", quality: 92 });
try {
  await first();
  assert.match(await page.title(), /^PortaSound/);
  assert.deepEqual(
    (await page.locator(".logo").allTextContents()).map((s) => s.trim()),
    ["PortaSound", "PortaSound"],
  );
  assert.equal(await page.locator(".shop").getAttribute("data-tone"), "day");
  assert(!/\p{Script=Han}/u.test(await page.locator(".shop").innerText()));
  await snap("store");
  console.log(
    "Галерея",
    await page.locator("[data-gl]").count(),
    await page.locator("h1").innerText(),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await snap("mobile");
  assert(await page.locator(".hero .down").isHidden());
  assert(await page.locator(".hero .scale").isVisible());
  assert(await page.locator(".hero .ruler").isHidden());
  const gallery = page.getByLabel("Фотографии товаров");
  assert(Math.abs((await gallery.boundingBox()).height / 844 - 0.7) < 0.02);
  await gallery.focus();
  assert.equal(
    await gallery.evaluate(
      (el) => getComputedStyle(el, "::after").outlineStyle,
    ),
    "none",
  );
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(350);
  const theme = async (name) => {
    await page.getByLabel("Цветовая тема").click();
    await page.getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(760);
  };
  await theme("Афиша");
  const backdrop = page.locator(".gallery-backdrop");
  const stage = await gallery.boundingBox();
  const poster = await backdrop.boundingBox();
  assert(Math.abs(poster.width - stage.width) < 1);
  assert(Math.abs(poster.x - stage.x) < 1);
  await page.setViewportSize({ width: 393, height: 715 });
  assert(
    Math.abs(
      (await backdrop.boundingBox()).height -
        (await gallery.boundingBox()).height,
    ) < 1,
  );
  await theme("Тёмный лак");
  assert.equal(
    await page.locator(".shop").getAttribute("data-tone"),
    "lacquer",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await theme("Ночь");
  await snap("night");
  await theme("Матча");
  await gallery.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(720);
  assert.match(await page.locator("h1").innerText(), /Kiri/);
  assert.equal(
    await gallery.evaluate(
      (el) => getComputedStyle(el, "::after").outlineStyle,
    ),
    "none",
  );
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(720);
  await page.getByLabel("Следующий товар").click();
  await page.waitForTimeout(720);
  assert.match(await page.locator("h1").innerText(), /Kiri/);
  await page.locator(".hero .try").click();
  await page.waitForSelector("canvas.model");
  await page
    .locator(".config")
    .getByRole("button", { name: "Ito Aka", exact: true })
    .click();
  await page.waitForTimeout(1100);
  await page
    .locator("#fitting")
    .screenshot({ path: "../docs/fit.jpg", quality: 92 });
  await page.locator(".compare-button").click();
  await page
    .locator(".config")
    .getByRole("button", { name: "Nami Yuki", exact: true })
    .click();
  await page
    .locator(".config")
    .getByRole("button", { name: "Ito Aoi", exact: true })
    .click();
  await page.locator(".config").getByText("4,4 мм", { exact: true }).click();
  await page.waitForTimeout(800);
  await page
    .locator("#fitting")
    .screenshot({ path: "../docs/comparison.jpg", quality: 92 });
  await page.locator(".expand").click();
  await page.keyboard.press("Escape");
  await page.locator(".config .cta").click();
  const cart = await page.locator(".shop > dialog").innerText();
  assert(cart.includes("Yuki") && cart.includes("Aoi") && cart.includes("4,4"));
  console.log("Готово", errors);
  assert.equal(errors.length, 0);
} finally {
  await browser.close();
}
