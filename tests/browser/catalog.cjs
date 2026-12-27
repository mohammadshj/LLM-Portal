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
    const infoLinks = ["راهنما", "درباره ما", "تماس با ما"];
    async function checkFooter() {
      const footer = page.getByRole("navigation", { name: "پیوندهای پورتال" });
      for (const name of infoLinks) {
        const button = footer.getByRole("button", { name, exact: true });
        await button.click();
        const dialog = page.getByRole("dialog", { name, exact: true });
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
    }
    async function checkSidebar() {
      const sidebar = page.locator(".portal-sidebar");
      await sidebar.waitFor();
      for (const name of infoLinks)
        assert.equal(await sidebar.getByRole("button", { name }).count(), 0);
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
    assert.equal(await page.locator(".portal-bar .theme-toggle").count(), 0);
    await page.locator('a.feature-card[href="/chat"]').click();
    await page.locator(".login-card").getByRole("combobox").click();
    await page.getByRole("option", { name: "تیره", exact: true }).click();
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
    await checkSidebar();
    await checkFooter();
    for (const name of ["داده‌های بنچمارک", "ارزیابی و مقایسه"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await page.getByRole("dialog").getByText("به‌زودی").waitFor();
      await page.keyboard.press("Escape");
    }
    const crumbs = page.getByRole("navigation", { name: "مسیر صفحه" });
    const homeLink = crumbs.getByRole("link", { name: "صفحه اصلی" });
    const catalogLink = crumbs.getByRole("link", {
      name: "مدل‌های زبانی پزشکی",
    });
    await page.locator('a.feature-card[href="/medical-models"]').click();
    await visible(".model-card");
    assert.equal(await catalogLink.getAttribute("aria-current"), "page");
    await homeLink.click();
    await visible(".medical-hero");
    await page.goBack();
    await visible(".model-card");
    const count = await page.locator(".model-card").count();
    assert.equal(await page.locator(".model-cover").count(), count);
    await page.locator(".model-cover .model-thumbnail").first().evaluate((img) => img.decode());
    await page.locator(".model-cover .medical-logo img").first().evaluate((img) => img.decode());
    const search = page.getByRole("searchbox", {
      name: "جستجوی مدل یا توسعه‌دهنده",
    });
    await page.getByRole("button", { name: "نمای فهرست" }).click();
    assert.equal(new URL(page.url()).searchParams.get("view"), "list");
    assert.equal(await page.locator(".model-cover").count(), 0);
    await search.fill("مدیترون");
    await page.getByRole("heading", { name: "Meditron", exact: true }).click();
    await page.getByRole("heading", { level: 1, name: "Meditron" }).waitFor();
    assert.equal(
      await crumbs.locator('[aria-current="page"]').innerText(),
      "Meditron",
    );
    await catalogLink.click();
    await visible(".model-card");
    assert.equal(await search.inputValue(), "مدیترون");
    await page
      .locator('.view-switch [aria-pressed="true"][aria-label="نمای فهرست"]')
      .waitFor();
    await page.getByRole("button", { name: "نمای شبکه‌ای" }).click();
    await search.fill("مايكروسافت");
    await page.getByRole("heading", { name: "BioGPT", exact: true }).waitFor();
    await page.locator(".model-card").filter({
      has: page.getByRole("heading", { name: "BioGPT", exact: true }),
    }).click();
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
    const filtered = page.locator(".model-card");
    assert.ok((await filtered.count()) > 1);
    assert.equal(
      await filtered.filter({ hasText: "70B" }).count(),
      await filtered.count(),
    );
    await page.goto(base + "/medical-models/pmc-llama");
    await visible(".model-banner");
    const download = page.getByRole("link", { name: "دانلود مشخصات کامل مدل" });
    const [report] = await Promise.all([
      page.waitForEvent("download"),
      download.click(),
    ]);
    assert.equal(report.suggestedFilename(), "pmc-llama.pdf");
    assert.equal(await report.failure(), null);
    const preview = page.locator(".catalog-preview button");
    await preview.click();
    const viewer = page.getByRole("dialog", { name: /PMC-LLaMA/ });
    await viewer.locator("img").evaluate((image) => image.decode());
    assert.equal(
      await viewer.locator("img").getAttribute("src"),
      await preview.locator("img").getAttribute("src"),
    );
    await viewer.getByRole("button", { name: "بزرگ‌نمایی" }).click();
    await viewer.locator('img[data-zoom="true"]').waitFor();
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    assert.ok(await preview.evaluate((el) => document.activeElement === el));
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
          assert.equal(
            await page
              .locator(".portal-bar input, .portal-bar [aria-label='جستجو در سایت']")
              .count(),
            0,
          );
          assert.ok(await homeLink.isVisible());
          if (route !== "/") assert.ok(await catalogLink.isVisible());
          if (route === "/medical-models") {
            assert.ok(
              await page.locator(".model-card").evaluateAll((cards) =>
                cards.every((card) => {
                  const cover = card.querySelector(".model-cover");
                  return cover && cover.clientWidth >= card.clientWidth - 2 &&
                    cover.clientHeight > 100 && card.scrollWidth <= card.clientWidth;
                }),
              ),
              "Card cover layout at " + width,
            );
            assert.ok(
              await crumbs.evaluate((nav) =>
                [...nav.querySelectorAll("a")].every(
                  (a) => a.scrollWidth <= a.clientWidth,
                ),
              ),
              "Clipped breadcrumb at " + width,
            );
          }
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
    await checkFooter();
    await page.getByRole("button", { name: "باز کردن منوی پورتال" }).click();
    await checkSidebar();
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
