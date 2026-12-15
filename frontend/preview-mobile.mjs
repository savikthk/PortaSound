import { chromium } from "@playwright/test";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({
  viewport: { width: 393, height: 715 },
  hasTouch: true,
  isMobile: true,
});
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const client = await page.context().newCDPSession(page);
const sleep = (ms) => page.waitForTimeout(ms);
const bounds = (selector) => page.locator(selector).boundingBox();
const swipe = async (x, y, dx, dy) => {
  const touch = (type, i) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd"
          ? []
          : [
              {
                x: Math.round(x + (dx * i) / 6),
                y: Math.round(y + (dy * i) / 6),
              },
            ],
    });
  await touch("touchStart", 0);
  for (let i = 1; i <= 6; i++) {
    await touch("touchMove", i);
    await sleep(36);
  }
  await sleep(115);
  await touch("touchEnd", 6);
  await sleep(400);
};
try {
  await page.goto(process.env.SHOP_URL || "http://127.0.0.1:3000", {
    waitUntil: "networkidle",
  });
  await page.waitForSelector(".hero");
  await page.evaluate(() => document.fonts.ready);
  await sleep(700);
  await swipe(195, 360, 0, -169);
  await sleep(500);
  assert.match(await page.locator("h1").innerText(), /Kiri/);
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.screenshot({ path: "../docs/mobile-kiri.jpg", quality: 92 });
  for (const [width, height] of [
    [393, 715],
    [320, 568],
    [360, 720],
    [375, 667],
    [430, 932],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await sleep(150);
    const [title, price, cta, area] = await Promise.all(
      ["h1", ".hero .price", ".hero .cta", ".gallery"].map(bounds),
    );
    console.log(
      width,
      height,
      "gallery",
      Math.round((100 * area.height) / height),
      "title",
      Math.round(title.height),
      "cta bottom",
      Math.round(cta.y + cta.height),
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert(title.x + title.width <= price.x);
    const [brand, nav, tools] = await Promise.all(
      ["header .logo", "header nav", "header .tools"].map(bounds),
    );
    assert(brand.x + brand.width < nav.x, "Logo and navigation overlap");
    assert(nav.x + nav.width < tools.x, "Navigation and tools overlap");
    assert(cta.y + cta.height <= height + 1);
  }
  await page.locator(".hero .try").tap();
  await page.waitForSelector("canvas.model");
  await sleep(1400);
  const canvas = page.locator("canvas.model");
  const box = await bounds("canvas.model");
  const shot = () => canvas.screenshot();
  const before = await shot();
  const top = await page.evaluate(() => scrollY);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await swipe(x, y, 91, 0);
  const rotated = await shot();
  assert(!rotated.equals(before), "Horizontal rotation");
  await swipe(x, y, 0, -70);
  assert(!(await shot()).equals(rotated), "Vertical rotation");
  assert.equal(await page.evaluate(() => scrollY), top);
  assert(!(await page.locator(".stage:modal").count()));
  const start = await bounds(".visual");
  const gap0 = (await bounds(".config")).y - start.y - start.height;
  await swipe(8, 605, 0, -290);
  const delta = (await page.evaluate(() => scrollY)) - top;
  const end = await bounds(".visual");
  const gap1 = (await bounds(".config")).y - end.y - end.height;
  console.log(
    "Scroll",
    delta,
    "model",
    start.y - end.y,
    "gap",
    gap0,
    gap1,
    "errors",
    errors,
  );
  assert(delta > 150);
  assert(Math.abs(start.y - end.y - delta) < 2);
  assert(gap1 >= 0 && Math.abs(gap0 - gap1) < 1);
  assert.equal(errors.length, 0);
} finally {
  await browser.close();
}
