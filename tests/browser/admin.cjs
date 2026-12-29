// Test accounts, models and ledger postings persist. Run against a disposable database.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const env = process.env,
  base = env.PORTAL_TEST_URL || "http://127.0.0.1:5173";
async function run() {
  const browser = await chromium.launch({
    executablePath: env.CHROMIUM_BIN || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 975 },
  });
  const errors = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 500) errors.push(r.status() + " " + r.url());
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const label = (name) => page.getByLabel(name, { exact: true });
  const save = async (name) => {
    await button(name).click();
    await button("تأیید و اجرا").click();
    await page.locator("dialog[open]").last().waitFor({ state: "hidden" });
  };
  async function login(who, password) {
    await page.goto(base + "/chat");
    await label("نام کاربری").fill(who);
    await label("رمز عبور").fill(password);
    await page.locator("form button.primary").click();
    await page.locator(".chat-start").waitFor();
  }
  async function shot(file) {
    if (env.PORTAL_SCREENSHOTS)
      await page.screenshot({
        path: path.join(env.PORTAL_SCREENSHOTS, file + ".png"),
      });
  }
  const visit = async (slug) => {
    await page.goto(base + "/settings/" + (slug ? slug + "/" : ""));
    await page.locator("#adm-title").waitFor();
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator('[role="alert"]').count(), 0, slug);
  };
  const name = "portal-" + Date.now(),
    group = "team-" + Date.now();
  try {
    await login(env.PROVIDER_TEST_ADMIN, env.PROVIDER_TEST_PASSWORD);
    await page.locator(".start-model:enabled").first().click();
    await page.locator("#prompt").fill("پیش‌نویس مدیریت");
    await page.locator('a.nav-item[href="/medical-models"]').click();
    await page.locator(".model-link").first().click();
    await page.locator('a.nav-item[href="/chat"]').click();
    assert.equal(await page.locator("#prompt").inputValue(), "پیش‌نویس مدیریت");
    await page.locator(".account-trigger").click();
    await button("تنظیمات").click();
    await page.getByText("نمای کلی سامانه").waitFor();
    await button("بازگشت به گفتگو").click();
    assert.equal(await page.locator("#prompt").inputValue(), "پیش‌نویس مدیریت");
    await page.locator(".account-trigger").click();
    await button("تنظیمات").click();
    await page.getByRole("link", { name: "گروه‌ها و دسترسی‌ها" }).click();
    await button("ایجاد گروه").click();
    await label("نام گروه").fill(group);
    await page.locator("summary").filter({ hasText: "مدل‌های گروه" }).click();
    await page
      .locator(".adm-options label")
      .filter({ hasText: "مدل نمایشی الف" })
      .first()
      .locator("input")
      .check();
    await save("ذخیرهٔ گروه");
    await page.getByText(group, { exact: true }).waitFor();
    await page.getByRole("link", { name: "کاربران", exact: true }).click();
    await button("ایجاد کاربر").click();
    await label("نام کاربری").fill(name);
    await label("ایجاد حساب بدون امکان ورود با رمز").check();
    await page.locator("summary").filter({ hasText: "عضویت گروه‌ها" }).click();
    await page
      .locator(".adm-options label")
      .filter({ hasText: group })
      .locator("input")
      .check();
    await save("ذخیرهٔ کاربر");
    await button("تغییر اعتبار " + name).click();
    await label("مبلغ هر حساب (تومان)").fill("25.4");
    await label("دلیل تغییر").fill("اعتبار آزمایش");
    await button("بازبینی عملیات").click();
    await button("انصراف").click();
    await save("بازبینی عملیات");
    await page
      .locator("tr")
      .filter({ hasText: name })
      .getByText("۲۵٫۴ تومان")
      .waitFor();
    await button("تراکنش‌ها " + name).click();
    await page
      .getByRole("button", { name: /جزئیات #/ })
      .first()
      .click();
    await page
      .locator("dialog")
      .getByText("اعتبار آزمایش", { exact: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await visit("models");
    await button("تنظیمات مدل نمایشی الف").click();
    await page.locator("[name=input]").fill("0.3");
    await button("ذخیرهٔ مدل").click();
    await page.locator("dialog").waitFor({ state: "hidden" });
    // The cached-input tariff can inherit the same value as the input tariff.
    const inputColumn = await page
      .getByRole("columnheader", { name: "ورودی", exact: true })
      .evaluate((cell) => cell.cellIndex);
    await page
      .locator("tr")
      .filter({ hasText: "مدل نمایشی الف" })
      .getByRole("cell")
      .nth(inputColumn)
      .filter({ hasText: "۰٫۳ تومان" })
      .waitFor();
    await visit("system");
    const compare = page.locator("[name=comparison]");
    const old = await compare.isChecked();
    await compare.click();
    await save("ذخیرهٔ تنظیمات");
    await page.reload();
    await compare.waitFor();
    assert.equal(await compare.isChecked(), !old);
    await compare.click();
    await save("ذخیرهٔ تنظیمات");
    for (const route of [
      "users",
      "billing",
      "usage",
      "transactions",
      "logs",
      "access",
      "system",
      "providers",
      "models",
      "",
    ]) {
      await visit(route);
      await page.evaluate(() => document.fonts.ready);
      if (["", "users", "models"].includes(route))
        await shot("admin-" + (route || "overview"));
      for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 960 });
        await page.waitForTimeout(100);
        assert.ok(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              document.querySelector(".adm-body").scrollWidth <=
                document.querySelector(".adm-body").clientWidth + 1,
          ),
          route + " overflow " + width,
        );
      }
    }
    await button("حالت تیره").click();
    await page.locator('html[data-theme="dark"]').waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await shot("admin-mobile");
    await button("باز کردن منوی مدیریت").click();
    await page.getByRole("link", { name: "کاربران", exact: true }).click();
    await button("ایجاد کاربر").waitFor();
    await page.evaluate(() => (document.documentElement.dir = "ltr"));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".adm-side").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await button("منوی حساب کاربری").click();
    await button("خروج از حساب").click();
    await label("نام کاربری").waitFor();
    assert.equal(
      (await page.request.get(base + "/api/admin/users/")).status(),
      403,
    );
    await page.setViewportSize({ width: 1200, height: 900 });
    await login(env.PROVIDER_TEST_MEMBER, env.PROVIDER_TEST_MEMBER_PASSWORD);
    await page.locator(".account-trigger").click();
    await button("تنظیمات").click();
    await page.locator(".account-panel .theme-setting").waitFor();
    assert.equal(new URL(page.url()).pathname, "/chat");
    for (const route of ["/settings/", "/settings/users/", "/providers/"]) {
      await page.goto(base + route);
      await page.getByText("دسترسی محدود", { exact: true }).waitFor();
      assert.equal(await page.locator(".admin-root").count(), 0);
    }
    assert.equal(
      (await page.request.get(base + "/api/admin/users/")).status(),
      403,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: Settings, draft, groups, users, funds, ledger, tariffs, comparison, refresh, responsive, member denial",
    );
  } catch (e) {
    await shot("admin-failed");
    console.log((await page.locator("body").innerText()).slice(-540), errors);
    throw e;
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
