// Requires the frontend Vite dev server only. No accounts or backend needed.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN,
  });
  try {
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        viewport: { width: mobile ? 360 : 1200, height: 800 },
        colorScheme: mobile ? "dark" : "light",
        reducedMotion: mobile ? "reduce" : "no-preference",
        isMobile: mobile,
        hasTouch: mobile,
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text());
      });
      page.setDefaultTimeout(5000);
      await page.goto(
        (process.env.PORTAL_TEST_URL || "http://127.0.0.1:5173") +
          "/tests/select.html",
      );
      await page.evaluate(() => {
        if (matchMedia("(prefers-color-scheme: dark)").matches)
          document.documentElement.dataset.theme = "dark";
        return document.fonts.ready;
      });
      const click = (target) => (mobile ? target.tap() : target.click());
      const button = (name) => page.getByRole("button", { name, exact: true });
      const combo = (name) => page.getByRole("combobox", { name, exact: true });
      const values = () =>
        page
          .locator("form")
          .evaluate((form) => Object.fromEntries(new FormData(form)));
      const choice = combo("انتخاب");
      const english = combo("English");
      const menu = page.getByRole("listbox");
      const focused = (target) =>
        target.evaluate((el) => el === document.activeElement);
      const connected = async (target, side) => {
        await menu.evaluate((el) =>
          Promise.all(el.getAnimations().map((a) => a.finished)),
        );
        const a = await target.boundingBox();
        const b = await menu.boundingBox();
        assert.equal(await target.getAttribute("data-side"), side);
        assert.ok(Math.abs(a.width - b.width) < 1 && Math.abs(a.x - b.x) < 1);
        assert.ok(
          Math.abs(
            side === "top" ? a.y - b.y - b.height : b.y - a.y - a.height,
          ) < 1,
        );
        assert.ok(b.y >= 0 && b.y + b.height <= page.viewportSize().height);
      };

      await click(button("Submit"));
      assert.ok(await focused(choice));
      assert.equal(await choice.getAttribute("aria-invalid"), "true");
      assert.ok(await combo("Disabled").isDisabled());
      const before = await english.boundingBox();
      await click(page.locator('label[for="choice"]'));
      await connected(choice, "bottom");
      assert.equal(
        await page
          .getByRole("listbox", { name: "انتخاب", exact: true })
          .count(),
        1,
      );
      assert.ok(
        await choice.evaluate((el) => {
          const icon = el.querySelector("svg");
          return new DOMMatrix(getComputedStyle(icon).transform).a === -1;
        }),
      );
      assert.deepEqual(await english.boundingBox(), before);
      assert.ok(
        await choice.evaluate(
          (el) =>
            el.querySelector("svg").getBoundingClientRect().x <
            el.querySelector("bdi").getBoundingClientRect().x,
        ),
      );
      await page.getByRole("option", { name: "یزد" }).click({ force: true });
      assert.equal(await choice.getAttribute("aria-expanded"), "true");
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      assert.deepEqual(await values(), { choice: "3", controlled: "a" });
      assert.ok(await focused(choice));
      await choice.press("Space");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Escape");
      assert.equal((await values()).choice, "3");
      await choice.dispatchEvent("keydown", { key: "ت" });
      await page.keyboard.press("Space");
      assert.equal((await values()).choice, "1");
      await choice.press("Enter");
      await page.keyboard.press("Tab");
      assert.ok(await focused(english));
      await page.keyboard.press("Shift+Tab");
      assert.ok(await focused(choice));
      await click(button("Add"));
      await click(choice);
      await click(english);
      assert.equal(await menu.count(), 1);
      assert.ok(
        await english.evaluate(
          (el) =>
            el.querySelector("svg").getBoundingClientRect().x >
            el.querySelector("bdi").getBoundingClientRect().x,
        ),
      );
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await click(button("Reset"));
      await choice.getByText("انتخاب کنید").waitFor();
      assert.equal(await choice.innerText(), "انتخاب کنید");
      assert.equal((await values()).controlled, "c");
      await click(choice);
      await click(choice);
      assert.equal(await menu.count(), 0);
      await click(choice);
      await page.mouse.click(4, 400);
      assert.equal(await menu.count(), 0);

      await click(button("Dialog"));
      const model = page.getByRole("dialog").getByRole("combobox");
      await click(model);
      await connected(model, "top");
      assert.equal(await combo("مدل").count(), 1);
      assert.ok(
        await menu.evaluate((el) => {
          const row = el.querySelector('[aria-selected="true"]');
          return (
            el.scrollHeight > el.clientHeight &&
            el.clientHeight <= 300 &&
            row.offsetTop >= el.scrollTop &&
            row.offsetTop + row.offsetHeight <=
              el.scrollTop + el.clientHeight + 1
          );
        }),
      );
      await page.locator("aside").evaluate((el) => (el.scrollTop = 270));
      await page.waitForFunction(
        () =>
          document.querySelector("dialog [role=combobox]").dataset.side ===
          "bottom",
      );
      await connected(model, "bottom");
      await page.setViewportSize({ width: mobile ? 320 : 950, height: 720 });
      await connected(model, "bottom");
      await model.press("Escape");
      assert.ok(await page.getByRole("dialog").isVisible());
      await click(model);
      await click(page.getByRole("option", { name: "Model 34", exact: true }));
      assert.equal(await model.innerText(), "Model 34");
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log(
      "PASS Select forms, keyboard, focus, touch, RTL/LTR, overlay geometry and scrolling.",
    );
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
