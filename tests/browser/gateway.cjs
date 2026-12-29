// Use a disposable database with a fresh member and at least one free, authorized compatible model.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const env = process.env,
  base = env.PORTAL_TEST_URL;
async function run() {
  const browser = await chromium.launch({
    executablePath: env.CHROMIUM_BIN || undefined,
  });
  const name = "client-" + Date.now(),
    errors = [];
  const login = async (user, pass, route) => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 940 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    page.setDefaultTimeout(7500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 500) errors.push(r.status());
    });
    await page.goto(base + route);
    await page.getByLabel("نام کاربری", { exact: true }).fill(user);
    await page.getByLabel("رمز عبور", { exact: true }).fill(pass);
    await page.locator("form button.primary").click();
    await page.locator(".gw").first().waitFor();
    return page;
  };
  const shot = async (page, file) => {
    await page.waitForLoadState("networkidle");
    await page.evaluate(async () => {
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => {})),
      );
    });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (env.PORTAL_SCREENSHOTS)
      await page.screenshot({
        path: path.join(env.PORTAL_SCREENSHOTS, file + ".png"),
      });
  };
  const button = (page, name) =>
    page.getByRole("button", { name, exact: true });
  try {
    const member = await login(
      env.PROVIDER_TEST_MEMBER,
      env.PROVIDER_TEST_MEMBER_PASSWORD,
      "/api-keys/",
    );
    await member.getByText(/هنوز کلیدی/).waitFor();
    const admin = await login(
      env.PROVIDER_TEST_ADMIN,
      env.PROVIDER_TEST_PASSWORD,
      "/settings/api-keys/",
    );
    await admin.goto(base + "/settings/system/");
    await button(admin, "ذخیره تنظیمات API").click();
    await button(admin, "تأیید و اجرا").click();
    await admin.locator("dialog[open]").waitFor({ state: "hidden" });
    await admin.goto(base + "/settings/api-keys/");
    if (env.PORTAL_TEST_EXPIRED === "1")
      await admin
        .locator("tbody")
        .getByText("منقضی", { exact: true })
        .first()
        .waitFor();
    const dialog = admin.locator("dialog[open]").first();
    const confirm = async () => {
      await button(admin, "تأیید و اجرا").click();
      await dialog.waitFor({ state: "hidden" });
    };
    await button(admin, "صدور کلید").click();
    await dialog.getByRole("combobox", { name: "کاربر", exact: true }).click();
    await admin
      .getByRole("option", { name: env.PROVIDER_TEST_MEMBER, exact: true })
      .click();
    await dialog.locator("input[name=name]").fill(name);
    await dialog.getByText("فقط مدل‌های منتخب").click();
    await dialog.locator("input[name=model]").first().check();
    const end = dialog.locator("input[name=end]"),
      valid = await end.inputValue();
    await end.fill("۱۴۰۱/۱۲/۳۱");
    await button(dialog, "صدور کلید").click();
    await dialog.getByRole("alert").waitFor();
    await end.fill(valid);
    await dialog.locator("input[name=networks]").fill("not-a-network");
    await button(dialog, "صدور کلید").click();
    await button(admin, "تأیید و اجرا").click();
    const warning = admin.locator("dialog[open]").last();
    await warning.getByText(/CIDR/).waitFor();
    await button(warning, "انصراف").click();
    await dialog.locator("input[name=networks]").fill("");
    await button(dialog, "صدور کلید").click();
    await confirm();
    const row = admin.getByRole("row").filter({ hasText: name });
    await row.waitFor();
    await admin.getByPlaceholder("جست‌وجوی کاربر یا کلید").fill(name);
    await row.waitFor();
    await shot(admin, "gateway-admin");
    await admin.setViewportSize({ width: 360, height: 810 });
    await shot(admin, "gateway-admin-phone");
    await admin.setViewportSize({ width: 1440, height: 940 });
    await button(row, "ویرایش").click();
    await dialog.locator("input[name=rpm]").fill("9");
    await button(dialog, "ویرایش").click();
    await confirm();
    await button(row, "تمدید").click();
    await button(dialog, "تمدید").click();
    await confirm();
    await button(row, "تعلیق").click();
    await button(dialog, "تعلیق").click();
    await confirm();
    await button(row, "فعال‌سازی").click();
    await button(dialog, "فعال‌سازی").click();
    await confirm();
    await member.reload();
    await button(member, "دریافت کلید").click();
    await button(member, "نمایش کلید کامل").click();
    await button(member, "کپی کلید").waitFor();
    if (env.PORTAL_TEST_MOCK === "1") {
      const outcome = await member.evaluate(async () => {
        const token = document.querySelector(
          "dialog .gw-copy code",
        ).textContent;
        const headers = {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        };
        const list = await (await fetch("/v1/models", { headers })).json();
        const r = await fetch("/v1/chat/completions", {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: list.data[0].id,
            messages: [{ role: "user", content: "fixture" }],
            stream: true,
          }),
        });
        return r.ok && (await r.text()).includes("data: [DONE]");
      });
      assert(outcome);
    }
    await button(member, "ذخیره کردم، بستن").click();
    await member.reload();
    await member.getByText(name, { exact: true }).waitFor();
    assert.equal(await button(member, "دریافت کلید").count(), 0);
    await button(member, "کپی نشانی پایه").click();
    assert.equal(
      await member.evaluate(() => navigator.clipboard.readText()),
      base + "/v1",
    );
    await member.getByText("Python · OpenAI", { exact: true }).click();
    await button(member, "کپی کد Python · OpenAI").click();
    assert(
      (await member.evaluate(() => navigator.clipboard.readText())).includes(
        "PORTAL_API_KEY",
      ),
    );
    await member.evaluate(() =>
      document.querySelector(".gw-personal").scrollTo(0, 0),
    );
    await shot(member, "gateway-keys");
    await member.setViewportSize({ width: 360, height: 810 });
    await member.emulateMedia({ colorScheme: "dark" });
    await member.waitForFunction(
      () => document.documentElement.dataset.theme === "dark",
    );
    await shot(member, "gateway-phone");
    await button(row, "گزارش").click();
    await admin.locator(".gw-stats").waitFor();
    await shot(admin, "gateway-report");
    await admin.goBack();
    await button(row, "ابطال دائمی").click();
    await dialog.locator("input[name=reason]").fill("end of test");
    await button(dialog, "ابطال دائمی").click();
    await confirm();
    await row.getByText("باطل", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log("Gateway browser checks passed");
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
