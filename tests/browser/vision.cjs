// Disposable local backend only. No external images, credentials or provider calls.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const user = "vision_" + randomBytes(6).toString("hex");
const password = randomBytes(24).toString("hex");
const base = process.env.PORTAL_TEST_URL || "http://127.0.0.1:5173";
const requests = [];
const server = http.createServer((req, res) => {
  if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
    res.writeHead(404);
    res.end();
    return;
  }
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    requests.push(JSON.parse(body));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const event = (payload) =>
      res.write("data: " + JSON.stringify(payload) + "\n\n");
    event({ choices: [{ delta: { content: "تصویر" } }] });
    setTimeout(() => {
      event({
        choices: [{ delta: { content: " دریافت شد" }, finish_reason: "stop" }],
      });
      event({
        choices: [],
        usage: { prompt_tokens: 110, completion_tokens: 8, total_tokens: 118 },
      });
      res.end("data: [DONE]\n\n");
    }, 650);
  });
});
function django(code) {
  execFileSync(
    "python",
    ["backend/manage.py", "shell", "-c", "import sys;exec(sys.stdin.read())"],
    {
      cwd: path.resolve(__dirname, "../.."),
      input: `
from django.contrib.auth import get_user_model
from portal.models import ModelConnection, LanguageModel, CreditTransaction
from portal.billing import change_credit
user="${user}"
password="${password}"
${code}
`,
    },
  );
}
async function run() {
  assert.equal(
    process.env.PORTAL_TEST_LOCAL,
    "1",
    "Requires a disposable host installation",
  );
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
  await new Promise((resolve) => server.listen(11982, "127.0.0.1", resolve));
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
  });
  const p = await browser.newPage({ viewport: { width: 1366, height: 880 } });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (err) => errors.push(err.message));
  const button = (name) => p.getByRole("button", { name, exact: true });
  const shot = async (n) => {
    if (process.env.PORTAL_SCREENSHOTS)
      await p.screenshot({
        path: path.join(process.env.PORTAL_SCREENSHOTS, n + ".png"),
      });
  };
  const choose = async (name) => {
    await button(name).click();
  };
  try {
    django(`
owner=get_user_model().objects.create_user(user,password=password)
change_credit(owner.pk,"grant",500000,"vision","test")
conn=ModelConnection.objects.create(name=user,base_url="http://127.0.0.1:11982/v1",api_key_env="")
for title,vision in [("Visual",True),("Text",False)]:
    LanguageModel.objects.create(name=user+" "+title,provider="openai",model_id=title,connection=conn,
        capability_overrides={"vision":vision},context_window=32000,
        input_price_per_million_rial=1000000,output_price_per_million_rial=1000000)
owner.account.allowed_models.set(conn.models.all())
`);
    await p.goto(base + "/chat");
    await p.getByLabel("نام کاربری", { exact: true }).fill(user);
    await p.getByLabel("رمز عبور", { exact: true }).fill(password);
    await p.locator("form button.primary").click();
    await choose(user + " Text");
    assert.ok(await button("پیوست تصویر").isDisabled());
    await button("گفتگوی تازه").click();
    await choose(user + " Visual");
    const attach = button("پیوست تصویر"),
      send = button("ارسال پیام");
    assert.ok(await attach.isEnabled());
    const data = await p.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 180;
      canvas.height = 120;
      const c = canvas.getContext("2d");
      c.fillStyle = "#a62637";
      c.fillRect(0, 0, 180, 120);
      c.fillStyle = "white";
      c.fillRect(80, 30, 20, 60);
      c.fillRect(60, 50, 60, 20);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const file = {
      name: "sample.png",
      mimeType: "image/png",
      buffer: Buffer.from(data, "base64"),
    };
    const input = p.locator('input[type="file"]');
    await input.setInputFiles({ ...file, buffer: Buffer.from("unsupported") });
    await p.locator(".upload-failure").waitFor();
    assert.ok(await send.isDisabled());
    await button("حذف تصویر ۱").click();
    await input.setInputFiles([file, file]);
    await p.locator('.image-draft img[src^="/api/images/"]').nth(1).waitFor();
    await button("حذف تصویر ۲").click();
    const insert = async (type) =>
      p.locator("#prompt").evaluate(
        (el, { data, type }) => {
          const transfer = new DataTransfer();
          transfer.items.add(
            new File(
              [Uint8Array.from(atob(data), (c) => c.charCodeAt(0))],
              "example.png",
              { type: "image/png" },
            ),
          );
          el.dispatchEvent(
            type === "drop"
              ? new DragEvent("drop", {
                  dataTransfer: transfer,
                  bubbles: true,
                  cancelable: true,
                })
              : new ClipboardEvent("paste", {
                  clipboardData: transfer,
                  bubbles: true,
                  cancelable: true,
                }),
          );
        },
        { data, type },
      );
    await insert("drop");
    await insert("paste");
    await p.locator('.image-draft img[src^="/api/images/"]').nth(2).waitFor();
    assert.equal(await button("انتخاب مدل").count(), 0);
    assert.ok(await send.isEnabled());
    await p.setViewportSize({ width: 320, height: 680 });
    await p.waitForTimeout(350);
    assert.ok(
      await p.evaluate(
        () =>
          document.querySelector(".composer-tools").scrollWidth <=
          document.querySelector(".composer-tools").clientWidth + 1,
      ),
    );
    await shot("vision-mobile");
    await p.setViewportSize({ width: 1366, height: 880 });
    await p.waitForTimeout(350);
    await shot("vision-preview");
    await send.click();
    await p.getByText("تصویر", { exact: true }).first().waitFor();
    await p.getByText("تصویر دریافت شد", { exact: true }).first().waitFor();
    await button("ویرایش پیام").waitFor();
    assert.equal(requests[0].stream, true);
    assert.equal(requests[0].messages[0].content.length, 3);
    assert.ok(
      requests[0].messages[0].content.every(
        (c) =>
          c.type === "image_url" &&
          c.image_url.url.startsWith("data:image/png;base64,"),
      ),
    );
    await button("بزرگ‌نمایی تصویر ۱").click();
    await p.locator(".image-viewer img").waitFor();
    await p.keyboard.press("Escape");
    await p.locator("#prompt").fill("ادامه");
    await send.click();
    await p.getByText("تصویر دریافت شد", { exact: true }).nth(1).waitFor();
    await button("ویرایش پیام").nth(1).waitFor();
    assert.deepEqual(requests[1].messages[0], requests[0].messages[0]);
    assert.equal(requests[1].messages.at(-1).content, "ادامه");
    await p.reload();
    await p.locator(".account-trigger").click();
    await button("تاریخچه گفتگوها").click();
    await button("گفتگوی تصویری").click();
    await p.locator(".turn-images img").nth(2).waitFor();
    await p.waitForTimeout(350);
    await p.locator(".thread").evaluate((el) => (el.scrollTop = 0));
    await shot("vision-history");
    await button("ویرایش پیام").first().click();
    await p.getByLabel("متن ویرایش‌شدهٔ پیام").fill("توضیح");
    await button("ذخیره و ارسال").click();
    await button("نسخهٔ قدیمی‌تر").waitFor();
    assert.equal(requests[2].messages.length, 1);
    assert.deepEqual(
      requests[2].messages[0].content.slice(1),
      requests[0].messages[0].content,
    );
    assert.equal(requests[2].messages[0].content[0].text, "توضیح");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: file input, removal, drop, paste, model changes, mobile, image-only SSE, follow-up, gallery, reload",
    );
  } catch (e) {
    await shot("vision-failure");
    throw e;
  } finally {
    await browser.close();
    django(`
CreditTransaction._base_manager.filter(user__username=user).delete()
get_user_model().objects.filter(username=user).delete()
LanguageModel.objects.filter(connection__name=user).delete()
ModelConnection.objects.filter(name=user).delete()
`);
  }
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.close());
