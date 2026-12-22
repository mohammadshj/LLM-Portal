// Read-only public portal checks. Use the same Playwright installation as streaming.cjs.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const brand = require("../../frontend/public/brand/settings.json");
const base = process.env.PORTAL_TEST_URL || "http://127.0.0.1:8080";
const path = require("node:path");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1500, height: 846 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.text().includes("Content Security Policy")) errors.push(m.text());
    });
    async function visible(selector) {
      await page.locator(selector).first().waitFor();
    }
    async function capture(name) {
      if (process.env.PORTAL_SCREENSHOTS)
        await page.screenshot({
          path: path.join(process.env.PORTAL_SCREENSHOTS, name + ".png"),
          fullPage: true,
        });
    }
    await page.goto(base);
    await visible(".feature-card");
    assert.deepEqual(
      await page.locator(".feature-card").evaluateAll((links) =>
        links.map((link) => link.getAttribute("href")),
      ),
      ["/chat", "/medical-models"],
    );
    assert.equal(
      await page
        .locator(".feature-card")
        .filter({ hasText: /بنچمارک|ارزیابی/ })
        .count(),
      0,
    );
    await page.evaluate(() => document.fonts.ready);
    await capture("medical-home");
    assert.ok((await page.title()).includes(brand.organization));
    await page
      .locator(".portal-sidebar .brand")
      .getByText(brand.organization)
      .waitFor();
    await page.getByRole("button", { name: "حالت تیره" }).click();
    await page.locator('a.feature-card[href="/chat"]').click();
    await page.locator('html[data-theme="dark"] .login-card').waitFor();
    assert.ok((await page.title()).includes(brand.organization));
    assert.ok(!(await page.title()).includes("%PORTAL_"));
    await page.locator(".brand").getByText(brand.organization).waitFor();
    await page.getByRole("link", { name: "صفحه اصلی" }).click();
    await page
      .locator('html[data-theme="dark"] .feature-card')
      .first()
      .waitFor();
    await page.evaluate(() => localStorage.removeItem("portal-theme"));
    await page.reload();
    for (const name of ["داده‌های بنچمارک", "ارزیابی و مقایسه"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await page.getByRole("dialog").getByText("به‌زودی").waitFor();
      await page.keyboard.press("Escape");
    }
    await page
      .getByRole("searchbox", { name: "جستجو در سایت" })
      .fill("مدیترون");
    await page.locator(".search-results a").first().click();
    await page.getByRole("heading", { level: 1, name: "Meditron" }).waitFor();
    await page.getByRole("link", { name: "بازگشت به فهرست مدل‌ها" }).click();
    await visible(".model-card");
    const count = await page.locator(".model-card").count();
    const search = page.getByRole("searchbox", {
      name: "جستجوی مدل یا توسعه‌دهنده",
    });
    await page.getByRole("button", { name: "نمای فهرست" }).click();
    assert.equal(new URL(page.url()).searchParams.get("view"), "list");
    const globalSearch = page.getByRole("searchbox", { name: "جستجو در سایت" });
    await globalSearch.fill("medical");
    await globalSearch.press("Enter");
    assert.equal(await search.inputValue(), "medical");
    await page.goBack();
    await page
      .locator('.view-switch [aria-pressed="true"][aria-label="نمای فهرست"]')
      .waitFor();
    await page.getByRole("button", { name: "نمای شبکه‌ای" }).click();
    await search.fill("مايكروسافت");
    await page.getByRole("heading", { name: "BioGPT", exact: true }).waitFor();
    await page.locator(".model-card").first().click();
    await page.reload();
    await page.getByRole("heading", { level: 1, name: "BioGPT" }).waitFor();
    await page.getByRole("link", { name: "بازگشت به فهرست مدل‌ها" }).click();
    assert.equal(await search.inputValue(), "مايكروسافت");
    await search.fill("no-such-medical-model");
    await page.getByRole("heading", { name: "مدلی پیدا نشد" }).waitFor();
    await page.getByRole("button", { name: "نمایش همه مدل‌ها" }).click();
    assert.equal(await page.locator(".model-card").count(), count);
    await page.getByRole("button", { name: "فیلترهای بیشتر" }).click();
    await page.getByRole("combobox", { name: "تعداد پارامترها" }).click();
    await page.getByRole("option", { name: "70B", exact: true }).click();
    await page.getByRole("heading", { name: "Meditron" }).waitFor();
    assert.equal(await page.locator(".model-card").count(), 1);
    await page.goto(base + "/medical-models/pmc-llama");
    await visible(".model-banner");
    assert.equal(await page.locator(".launch-chat").count(), 0);
    assert.doesNotMatch(
      await page.locator(".model-detail").innerText(),
      /نتایج بنچمارک|نتایج ارزیابی|PubMedQA|MedQA/,
    );
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".portal-sidebar").isVisible(), false);
    assert.equal(await page.locator(".portal-bar").isVisible(), false);
    assert.ok(await page.locator(".model-banner").isVisible());
    await page.emulateMedia({ media: "screen" });
    await page.goto(base + "/medical-models/unknown-model");
    await page.getByRole("heading", { name: "صفحه پیدا نشد" }).waitFor();

    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 390, 768, 1024, 1500]) {
        await page.setViewportSize({ width, height: 846 });
        for (const route of [
          "/",
          "/medical-models",
          "/medical-models/alpacare",
          "/medical-models/pmc-llama",
        ]) {
          await page.goto(base + route);
          await page
            .locator(
              'html[data-theme="' + colorScheme + '"] .portal-content h1',
            )
            .waitFor();
          await page.evaluate(() => document.fonts.ready);
          assert.ok(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth &&
                [
                  ...document.querySelectorAll(
                    ".portal-content, .portal-bar, .portal-sidebar",
                  ),
                ].every((el) => el.scrollWidth <= el.clientWidth),
            ),
            "Horizontal overflow at " + width + " " + route,
          );
          if (
            width === 1500 &&
            colorScheme === "light" &&
            route === "/medical-models"
          )
            await capture("medical-catalog");
          if (
            width === 1500 &&
            colorScheme === "light" &&
            route === "/medical-models/alpacare"
          )
            await capture("medical-detail");
          if (width === 390 && route === "/")
            await capture("medical-mobile-" + colorScheme);
        }
      }
    }
    await page.goto(base);
    await visible(".medical-hero");
    assert.ok(
      await page
        .locator(".medical-hero")
        .evaluate((el) => el.getAnimations({ subtree: true }).length > 0),
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await page
        .locator(".medical-hero")
        .evaluate((el) => el.getAnimations({ subtree: true }).length),
      0,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base);
    await page.getByRole("button", { name: "باز کردن منوی پورتال" }).click();
    await page
      .getByRole("dialog")
      .getByRole("link", { name: "گفتگو با مدل‌ها" })
      .click();
    await page.getByRole("heading", { name: "ورود به پورتال" }).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Public routes, search, filters, source detail, navigation and responsive themes passed.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
