// Frontend integration only. Intercept every API call, including mutations.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const base = process.env.PORTAL_TEST_URL || "http://127.0.0.1:8080";
async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN,
  });
  const p = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
  });
  p.setDefaultTimeout(6500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text());
  });
  const user = {
    username: "member.test",
    is_staff: false,
    enable_model_comparison: true,
    credit_version: 1,
    credit_available_rial: 1234560,
    credit_reserved_rial: 0,
    credit_used_rial: 0,
    credit_limit_rial: 1234560,
    image_limits: { count: 2, pixels: 10000, bytes: 1048576, edge: 100 },
  };
  const models = [
    ["Gemma 3 12B IT", "Google", "gemma"],
    ["Claude Sonnet", "Anthropic", "claude"],
    ["DeepSeek R1", "DeepSeek", "deepseek"],
    ["GPT-4o", "OpenAI", "openai"],
    ["Gemini Flash", "Google", "gemini"],
    ["Llama 3.3 70B", "Meta", "meta"],
  ].map(([name, provider, logo_key], i) => ({
    id: i + 1,
    name,
    provider,
    provider_name: provider,
    logo_key,
    model_id: name,
    available: true,
    input_price_per_million_rial: 1,
    output_price_per_million_rial: 1,
    reasoning_profile: {
      controls: [],
      exclusive: [],
      available: true,
      mandatory: false,
    },
    capabilities: {
      vision: i % 2 === 0,
      reasoning: i % 3 !== 0,
      streaming: true,
    },
    thinking_levels: [],
  }));
  const threads = [],
    sent = [];
  let catalog = models;
  await p.route("**/api/**", (r) => {
    const req = r.request(),
      url = new URL(req.url()).pathname;
    const json = (data) => r.fulfill({ json: data });
    if (url === "/api/auth/me/") return json(user);
    if (url === "/api/auth/csrf/") return json({ csrfToken: "token" });
    if (url === "/api/models/") return json(catalog);
    if (url === "/api/conversations/") {
      if (req.method() === "GET") return json({ next: null, results: threads });
      const id = threads.length + 1;
      const thread = {
        id,
        title: "گفتگوی " + id,
        messages: [],
        errors: [],
        created_at: new Date().toISOString(),
      };
      threads.push(thread);
      return json(thread);
    }
    const thread = threads.find((t) =>
      url.startsWith("/api/conversations/" + t.id + "/"),
    );
    if (thread && url.endsWith("/stream/")) {
      const { request_id, content, model_ids } = req.postDataJSON();
      sent.push([thread.id, model_ids]);
      const common = {
        request_id,
        status: "completed",
        content,
        input_tokens: 1,
        output_tokens: 1,
      };
      thread.messages.push({
        ...common,
        id: thread.messages.length + 1,
        role: "user",
        model_name: null,
      });
      for (const id of model_ids)
        thread.messages.push({
          ...common,
          id: thread.messages.length + 1,
          role: "assistant",
          model_id: id,
          model_name: models[id - 1].name,
          content: "reply-" + sent.length + "-" + id,
        });
      thread.active_leaf = thread.messages.at(-1).id;
      return r.fulfill({
        contentType: "text/event-stream",
        body: ["start", "done"]
          .map(
            (type) =>
              "data: " +
              JSON.stringify({ type, request_id, conversation_id: thread.id }) +
              "\n\n",
          )
          .join(""),
      });
    }
    if (thread) return json(thread);
    errors.push(url);
    return r.abort();
  });
  const button = (name) => p.getByRole("button", { name, exact: true });
  const input = p.locator("#prompt");
  const capture = async (name) => {
    await p.evaluate(() => document.fonts.ready);
    if (process.env.PORTAL_SCREENSHOTS)
      await p.screenshot({
        path: path.join(process.env.PORTAL_SCREENSHOTS, name + ".png"),
      });
  };
  const send = async (n, id, compare = false) => {
    await input.fill("پیام " + n);
    await button(compare ? "مقایسهٔ پاسخ‌ها" : "ارسال پیام").click();
    await p.getByText("reply-" + n + "-" + id, { exact: true }).waitFor();
  };
  try {
    await p.goto(base + "/chat");
    await button(models[0].name).waitFor();
    assert.equal(await input.count(), 0);
    assert.equal(await button("انتخاب مدل").count(), 0);
    await capture("start");
    await button("مشخصات " + models[0].name).click();
    await p.locator("dialog .model-specs").waitFor();
    await p.keyboard.press("Escape");
    const search = p.getByLabel("جست‌وجوی مدل");
    await search.fill("claude");
    await search.press("ArrowDown");
    await p.keyboard.press("Enter");
    await input.waitFor();
    assert.equal(await button("انتخاب مدل").count(), 0);
    assert.equal(await button("مقایسه مدل‌ها").count(), 0);
    await send(1, 2);
    await send(2, 2);
    await p.reload();
    await p.locator(".account-trigger").click();
    await button("تاریخچه گفتگوها").click();
    await button("گفتگوی 1").click();
    await send(3, 2);
    await button("ویرایش پیام").first().click();
    await p.getByLabel("متن ویرایش‌شدهٔ پیام").fill("ویرایش");
    await button("ذخیره و ارسال").click();
    await p.getByText("reply-4-2", { exact: true }).waitFor();
    await button("عملیات پاسخ").first().click();
    await button("تولید مجدد پاسخ").click();
    await p.getByText("reply-5-2", { exact: true }).waitFor();
    catalog = models.filter((m) => m.id !== 2);
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await button("شروع گفتگوی تازه").waitFor();
    assert.equal(await input.count(), 0);
    catalog = models;
    await button("گفتگوی تازه").click();
    await button("مقایسه مدل‌ها").click();
    await p.waitForURL("**/chat/compare");
    await button(models[0].name).click();
    assert.ok(await button("شروع مقایسه").isDisabled());
    await button(models[2].name).click();
    await button("شروع مقایسه").click();
    await send(6, 1, true);
    await p.reload();
    await p.locator(".account-trigger").click();
    await button("تاریخچه گفتگوها").click();
    await button("گفتگوی 2").click();
    await send(7, 3, true);
    assert.equal(new URL(p.url()).pathname, "/chat/compare");
    await button("گفتگوی تازه").click();
    await p.waitForURL("**/chat");
    await button(models[0].name).waitFor();
    assert.equal(await input.count(), 0);
    assert.deepEqual(sent, [
      [1, [2]],
      [1, [2]],
      [1, [2]],
      [1, [2]],
      [1, [2]],
      [2, [1, 3]],
      [2, [1, 3]],
    ]);
    user.enable_model_comparison = false;
    await p.emulateMedia({ colorScheme: "dark" });
    await p.goto(base + "/chat/compare");
    await p.waitForURL("**/chat");
    await button(models[0].name).waitFor();
    assert.equal(await button("مقایسه مدل‌ها").count(), 0);
    assert.equal(await button("شروع مقایسه").count(), 0);
    for (const width of [320, 390]) {
      await p.setViewportSize({ width, height: 820 });
      await capture("start-" + width);
      assert.ok(
        await p
          .locator(".chat-start")
          .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      );
    }
    await button(models[0].name).tap();
    await input.waitFor();
    await p.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => {})),
      ),
    );
    await capture("chat-chosen");
    assert.deepEqual(errors, []);
    console.log(
      "Passed chat cards, model binding, history, access, comparison and mobile",
    );
  } catch (e) {
    console.error(errors, await p.locator("body").innerText());
    throw e;
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
