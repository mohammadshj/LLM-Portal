// Only run against a disposable portal database with the local fixture origin allowed.
const { chromium } = require("playwright");
const http = require("node:http");
const assert = require("node:assert/strict");
const path = require("node:path");
const env = process.env;
const base = env.PORTAL_TEST_URL || "http://127.0.0.1:5173";
const port = 11982;
const name = env.PROVIDER_TEST_NAME || "NVIDIA · آزمایش";
const secret = "synthetic-key-for-catalog";
const rows = [
  {
    id: "google/gemma-3-12b-it",
    name: "Gemma 3 12B IT",
    capabilities: { vision: true, tool_calling: true },
    context_length: 8192,
    max_output_tokens: 1024,
  },
  {
    id: "google/gemma-3-4b-it",
    name: "Gemma 3 4B IT",
    capabilities: { vision: true },
  },
  {
    id: "moonshotai/kimi-k2",
    name: "Kimi K2",
    supported_parameters: [
      { name: "reasoning_effort", options: ["low", "high"] },
      "tools",
    ],
  },
  { id: "nvidia/nv-embed-v1", name: "NV Embed", type: "embedding" },
  {
    id: "deepseek-ai/deepseek-v3",
    name: "DeepSeek V3",
    capabilities: { streaming: true },
  },
  {
    id: "minimaxai/minimax-m2",
    name: "MiniMax M2",
    capabilities: { reasoning: true, tool_calling: true },
  },
  { id: "private/opaque" },
  { id: "epfl-llm/meditron-70b", name: "Meditron 70B" },
];
let calls = 0,
  probes = 0;
const server = http.createServer((req, res) => {
  if (req.method === "POST") {
    assert.equal(req.url, "/v1/embeddings");
    assert.equal(req.headers.authorization, "Bearer " + secret);
    probes++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ data: [{ embedding: [0.1, -0.2] }] }));
    return;
  }
  calls++;
  assert.equal(req.method, "GET");
  assert.equal(req.url, "/v1/models");
  res.setHeader("Content-Type", "application/json");
  if (req.headers.authorization !== "Bearer " + secret) {
    res.writeHead(401);
    res.end("{}");
    return;
  }
  setTimeout(() => res.end(JSON.stringify({ data: rows })), 850);
});
async function run() {
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const browser = await chromium.launch({
    executablePath: env.CHROMIUM_BIN || "/usr/bin/chromium",
  });
  const p = await browser.newPage({ viewport: { width: 1440, height: 1040 } });
  p.setDefaultTimeout(10000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => p.getByRole("button", { name, exact: true });
  async function capture(file) {
    if (env.PORTAL_SCREENSHOTS)
      await p.screenshot({
        path: path.join(env.PORTAL_SCREENSHOTS, file + ".png"),
      });
  }
  try {
    await p.goto(base + "/providers/");
    await p.getByLabel("نام کاربری").fill(env.PROVIDER_TEST_ADMIN);
    await p
      .getByLabel("رمز عبور", { exact: true })
      .fill(env.PROVIDER_TEST_PASSWORD);
    await p.locator("form button.primary").click();
    await button("NVIDIA").click();
    assert.equal(
      await p.locator("#provider-host").inputValue(),
      "https://integrate.api.nvidia.com/v1",
    );
    await p.getByLabel("نام اتصال").fill(name);
    await p.locator("#provider-host").fill("http://127.0.0.1:" + port + "/v1");
    await p.locator("#provider-key").fill("incorrect");
    await p.getByRole("alert").waitFor();
    await p.locator("#provider-key").fill(secret);
    await p.getByText("در حال کشف مدل‌ها…").waitFor();
    await p.locator(".inventory-row").first().waitFor();
    assert.equal(await p.locator(".inventory-row").count(), rows.length);
    assert.equal(calls, 2);
    assert.equal(
      await p.locator('.inventory-row img[src$="/gemma.svg"]').count(),
      2,
    );
    assert.ok((await p.locator(".model-group").count()) >= 5);
    await p.getByLabel("جست‌وجوی مدل").fill("missing123");
    await p.locator(".provider-empty").waitFor();
    await p.getByLabel("جست‌وجوی مدل").fill("");
    await p.locator(".cap-filters button").first().click();
    assert.equal(await p.locator(".inventory-row").count(), 2);
    await p.locator(".cap-filters button").first().click();
    await p.locator(".cap-vision").first().hover();
    await p.getByRole("tooltip").waitFor();
    await button("ذخیره و همگام‌سازی").click();
    await button("تنظیمات NV Embed").click();
    const probe = button("آزمون embedding با تأیید هزینه");
    p.once("dialog", (dialog) => dialog.dismiss());
    await probe.click();
    assert.equal(probes, 0);
    p.once("dialog", (dialog) => dialog.accept());
    await probe.click();
    await p.getByText("پاسخ آزمون مدل ذخیره‌شده معتبر بود.").waitFor();
    assert.equal(probes, 1);
    await p.keyboard.press("Escape");
    await button("تنظیمات Gemma 3 12B IT").click();
    await p.locator("[name=input]").fill("12000");
    await p.locator("[name=output]").fill("34000");
    await p.locator("[name=enabled]").check();
    await p.getByText(/مجوز کاربران/).click();
    await p.getByLabel(env.PROVIDER_TEST_MEMBER, { exact: true }).check();
    await button("ذخیرهٔ مدل").click();
    await p.getByText("منتشرشده", { exact: true }).waitFor();
    const selectModel = p.getByLabel("انتخاب Gemma 3 12B IT", { exact: true });
    await selectModel.check();
    await button("توقف گروهی").click();
    await button("تنظیمات Gemma 3 12B IT").waitFor();
    assert.equal(await p.getByText("منتشرشده", { exact: true }).count(), 0);
    await selectModel.check();
    await button("انتشار گروهی").click();
    await p.getByText("منتشرشده", { exact: true }).waitFor();
    await button("همگام‌سازی مدل‌ها").click();
    await button("تنظیمات Gemma 3 12B IT").waitFor();
    assert.equal(await p.locator("#provider-key").inputValue(), "");
    assert.equal(await p.evaluate(() => document.documentElement.dir), "rtl");
    await p.evaluate(() => document.fonts.ready);
    await p.locator(".provider-body").evaluate((el) => (el.scrollTop = 0));
    await p.mouse.move(4, 4);
    await capture("providers-light");
    await button("حالت تیره").click();
    await p.locator('html[data-theme="dark"]').waitFor();
    await p.waitForTimeout(300);
    await capture("providers-dark");
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 960 });
      assert.ok(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector(".provider-body").scrollWidth <=
              document.querySelector(".provider-body").clientWidth + 1,
        ),
        "wide layout " + width,
      );
    }
    await button("تنظیمات Meditron 70B").click();
    await p.locator("[name=input]").fill("0");
    await p.locator("[name=output]").fill("0");
    await p.locator("[name=enabled]").check();
    await p.getByText(/مجوز کاربران/).click();
    await p.getByLabel(env.PROVIDER_TEST_MEMBER, { exact: true }).check();
    await button("ذخیرهٔ مدل").click();
    await p.locator("dialog[open]").waitFor({ state: "hidden" });
    await p.context().clearCookies();
    await p.goto(base + "/chat");
    await p.getByLabel("نام کاربری").fill(env.PROVIDER_TEST_MEMBER);
    await p
      .getByLabel("رمز عبور", { exact: true })
      .fill(env.PROVIDER_TEST_MEMBER_PASSWORD);
    await p.locator("form button.primary").click();
    await button("انتخاب مدل").click();
    const search = p.getByLabel("جست‌وجوی مدل");
    await search.fill("gemma");
    await search.press("ArrowDown");
    const radio = p.getByRole("radio", { name: "Gemma 3 12B IT" });
    assert.ok(await radio.evaluate((e) => document.activeElement === e));
    await radio.press("Space");
    assert.ok(await radio.isChecked());
    await p.getByLabel("مشخصات Gemma 3 12B IT").click();
    await p.getByText("8,192").waitFor();
    assert.equal(await p.getByRole("radio").count(), 1);
    await capture("selector-dark");
    await p.setViewportSize({ width: 390, height: 844 });
    await capture("selector-mobile");
    assert.ok(
      await p.evaluate(
        () =>
          document.querySelector("dialog").scrollWidth <=
          document.querySelector("dialog").clientWidth + 1,
      ),
    );
    await button("انجام شد").click();
    await p.locator("#prompt").fill("پیش‌نویس مدل");
    await button("باز کردن منوی پورتال").click();
    await p.locator('a.nav-item[href="/medical-models"]').click();
    await p.locator('.model-link[href*="/meditron"]').click();
    await button("گفتگو با این مدل").click();
    await button("حذف از انتخاب Meditron 70B").waitFor();
    assert.equal(await p.locator("#prompt").inputValue(), "پیش‌نویس مدل");
    await p.locator(".profile-link").click();
    await p.getByRole("heading", { level: 1, name: "Meditron" }).waitFor();
    await p.context().clearCookies();
    await p.reload();
    await p.getByRole("heading", { level: 1, name: "Meditron" }).waitFor();
    assert.equal(await p.locator(".launch-chat").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "Provider UI, automatic preview, sync, publication, grants, selector and responsive checks passed",
    );
  } catch (e) {
    await capture("failure");
    console.log(
      await p
        .locator("body")
        .innerText()
        .then((s) => s.slice(-600)),
      errors,
    );
    throw e;
  } finally {
    await browser.close();
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.close());
