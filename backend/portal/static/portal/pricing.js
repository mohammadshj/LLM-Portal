document.addEventListener("DOMContentLoaded", () => {
  const field = (name) => document.getElementById("id_" + name);
  const currency = field("pricing_currency");
  if (!currency) return;
  const usd = [
    "input_price_per_million_usd",
    "output_price_per_million_usd",
    "markup_percent",
    "cached_input_price_per_million_usd",
  ].map(field);
  const fixed = ["input_toman", "output_toman", "cached_input_toman"].map(field);
  const summary = document.createElement("p");
  summary.setAttribute("role", "status");
  currency.closest("fieldset").append(summary);
  let timer, controller;
  function update() {
    clearTimeout(timer);
    controller?.abort();
    const dynamic = currency.value === "USD";
    for (const element of [...fixed, ...usd]) {
      const shown = usd.includes(element) === dynamic;
      element.closest(".form-row").hidden = !shown;
      element.disabled = !shown && element !== usd[2];
      if (!dynamic && element === usd[2]) element.value = "0";
    }
    summary.textContent = "";
    if (!dynamic) return;
    controller = new AbortController();
    const signal = controller.signal;
    timer = setTimeout(async () => {
      try {
        const [incoming, outgoing, markup] = usd.map((el) => el.value || "0");
        const response = await fetch("/api/admin/exchange-rate/", {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            "X-CSRFToken": document.querySelector("[name=csrfmiddlewaretoken]")
              .value,
          },
          body: JSON.stringify({
            action: "preview",
            confirm: true,
            incoming,
            cached: field("cached_input_price_per_million_usd").value || incoming,
            outgoing,
            markup,
          }),
        });
        const data = await response.json();
        if (signal.aborted) return;
        const money = (n) =>
          (n / 10).toLocaleString("fa-IR", { maximumFractionDigits: 1 });
        const rate = data.rate;
        summary.textContent =
          data.detail ||
          (rate
            ? "دلار به تومان " +
              Number(rate.toman).toLocaleString("fa-IR") +
              " · " +
              new Date(rate.market).toLocaleString("fa-IR", {
                timeZone: "Asia/Tehran",
              }) +
              " · ورودی / کش / خروجی خام " +
              money(data.incoming[0]) +
              " / " +
              money(data.cached[0]) +
              " / " +
              money(data.outgoing[0]) +
              " · فروش " +
              money(data.incoming[1]) +
              " / " +
              money(data.cached[1]) +
              " / " +
              money(data.outgoing[1]) +
              " تومان"
            : "نرخ معتبر در دسترس نیست.");
      } catch {
        if (!signal.aborted) summary.textContent = "خطا در پیش‌نمایش";
      }
    }, 300);
  }
  for (const element of [currency, ...usd])
    element.addEventListener("input", update);
  update();
});
