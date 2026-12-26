// Only run on a disposable, freshly migrated database with seed_demo.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const env = process.env;
const base = env.PORTAL_TEST_URL || "http://127.0.0.1:5173";
async function run() {
  assert.equal(env.PORTAL_TEST_LOCAL, "1");
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
  const browser = await chromium.launch({
    executablePath: env.CHROMIUM_BIN || undefined,
  });
  const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(12000);
  const button = (name) => p.getByRole("button", { name, exact: true });
  const field = (name) => p.locator('[name="' + name + '"]');
  const shot = async (n) => {
    if (env.PORTAL_SCREENSHOTS)
      await p.screenshot({ path: env.PORTAL_SCREENSHOTS + "/" + n + ".png" });
  };
  try {
    await p.goto(base + "/chat");
    await p
      .getByLabel("نام کاربری", { exact: true })
      .fill(env.PROVIDER_TEST_ADMIN);
    await p
      .getByLabel("رمز عبور", { exact: true })
      .fill(env.PROVIDER_TEST_PASSWORD);
    await p.locator("form button.primary").click();
    await p.locator("#prompt").waitFor();
    await p.locator(".account-trigger").click();
    await button("تنظیمات").click();
    await p.getByRole("link", { name: "مدیریت نرخ ارز" }).click();
    await field("toman").fill("150000");
    const expiry = new Date(Date.now() + (60 + 210) * 60000)
      .toISOString()
      .slice(0, 16);
    await field("valid_until").fill(expiry);
    await field("reason").fill("آزمون تعرفه");
    await button("ثبت نرخ دستی").click();
    await button("تأیید و اجرا").click();
    await button("بازگشت به نرخ خودکار").waitFor();
    await shot("exchange");
    await p.setViewportSize({ width: 360, height: 800 });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await shot("exchange-mobile");
    await p.setViewportSize({ width: 1440, height: 940 });
    await p.goto(base + "/settings/models/");
    await button("تنظیمات مدل نمایشی الف").click();
    await p.getByRole("combobox", { name: "نوع قیمت‌گذاری" }).click();
    await p.getByRole("option", { name: "تعرفه شناور دلاری" }).click();
    await field("incoming").fill("2");
    await field("outgoing").fill("8");
    await field("markup").fill("10");
    await p
      .locator(".tariff-preview")
      .getByText("۳۳۰٬۰۰۰ تومان", { exact: true })
      .waitFor();
    await p
      .locator(".tariff-preview")
      .getByText("۱٬۳۲۰٬۰۰۰ تومان", { exact: true })
      .waitFor();
    await shot("exchange-tariff");
    await button("ذخیرهٔ مدل").click();
    await p.locator("dialog[open]").waitFor({ state: "hidden" });
    await p
      .locator("tr")
      .filter({ hasText: "مدل نمایشی الف" })
      .getByRole("cell", { name: "۳۳۰٬۰۰۰ تومان", exact: true })
      .waitFor();
    await p.goto(base + "/chat");
    await button("انتخاب مدل").click();
    await p.getByRole("radio", { name: "مدل نمایشی الف" }).waitFor();
    await p
      .locator(".model-option")
      .filter({ hasText: "مدل نمایشی الف" })
      .getByText(/تعرفه شناور/)
      .first()
      .waitFor();
    await p.goto(base + "/settings/exchange-rate/");
    await button("بازگشت به نرخ خودکار").click();
    await button("تأیید و اجرا").click();
    await p
      .getByText(/نرخ معتبر در دسترس نیست/)
      .first()
      .waitFor();
    await p.goto(base + "/chat");
    await button("انتخاب مدل").click();
    assert.ok(
      await p.getByRole("radio", { name: "مدل نمایشی الف" }).isDisabled(),
    );
    assert.ok(await p.getByRole("radio", { name: "مدل نمایشی ب" }).isEnabled());
    assert.deepEqual(errors, []);
    console.log(
      "PASS manual rate, mobile, USD preview, markup, save, picker, expiry fallback",
    );
  } catch (e) {
    await shot("exchange-fail");
    throw e;
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
