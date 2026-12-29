import { CopyButton } from "../ui";
export function Guide({ base, model }: { base: string; model: string }) {
  const example = !!model;
  model = model || "MODEL_ID";
  const payload = JSON.stringify({
    model,
    messages: [{ role: "user", content: "سلام" }],
  });
  const samples: Record<string, string> = {
    "Python · OpenAI": `import os
from openai import OpenAI
client = OpenAI(base_url="${base}", api_key=os.environ["PORTAL_API_KEY"])
print(client.models.list())
request = ${payload}
print(client.chat.completions.create(**request).choices[0].message.content)
for part in client.chat.completions.create(**request, stream=True):
    if part.choices:
        print(part.choices[0].delta.content or "", end="")`,
    "Python · httpx": `import os, httpx
headers = {"Authorization": "Bearer " + os.environ["PORTAL_API_KEY"]}
response = httpx.post("${base}/chat/completions", headers=headers, json=${payload}, timeout=180)
response.raise_for_status()
print(response.json())`,
    "JavaScript · Node.js": `import OpenAI from "openai";
const client = new OpenAI({ baseURL: "${base}", apiKey: process.env.PORTAL_API_KEY });
console.log(await client.chat.completions.create(${payload}));`,
    cURL: `curl "${base}/chat/completions" -H "Authorization: Bearer $PORTAL_API_KEY" -H 'Content-Type: application/json' -d '${payload}'`,
    Postman: `POST ${base}/chat/completions
Authorization: Bearer {{PORTAL_API_KEY}}
Content-Type: application/json

${payload}`,
    n8n: `HTTP Request → POST ${base}/chat/completions
Authentication → Generic Credential Type → Bearer Auth
Send Body → JSON
${payload}`,
    "Open WebUI": `Admin Panel → Settings → Connections → OpenAI
URL: ${base}
API Key: <PORTAL_API_KEY>
Model: ${model}`,
  };
  return (
    <section className="adm-card gw-guide">
      <h2>راهنمای اتصال</h2>
      <p>
        برای هر درخواست، تاریخچه را همراه پیام جدید بفرستید. کلید را فقط روی
        سرور و در محل امن نگه دارید. آن را در نشانی، کد مرورگر یا مخزن ننویسید.
        در صورت افشا از مدیر بخواهید کلید را باطل کند.
      </p>
      <code dir="ltr">Authorization: Bearer &lt;PORTAL_API_KEY&gt;</code>
      <p>
        با درخواست GET به مسیرهای زیر می‌توانید مدل‌ها، اعتبار ریالی، مصرف و
        مشخصات کلید را ببینید. در هر تومان ۱۰ ریال است.
      </p>
      {["models", "balance", "usage", "key/info"].map((path) => (
        <div key={path} className="gw-copy">
          <code dir="ltr">{base + "/" + path}</code>
          <CopyButton text={base + "/" + path} label={"کپی " + path} />
        </div>
      ))}
      <p>
        خطای ۴۰۱ مربوط به اعتبار کلید و ۴۰۳ مربوط به مجوز است. برای ۴۲۹، سقف
        هزینه، تعداد درخواست، توکن در دقیقه و هم‌زمانی را بررسی کنید. قبل از
        تلاش دوباره به <bdi>Retry-After</bdi> توجه کنید. برای خطای ۵۰۲ یا ۵۰۴
        شناسه درخواست را به مدیر بدهید.
      </p>
      <p>
        در حالت جریانی، بخش‌های پاسخ به ترتیب در <bdi>delta.content</bdi>{" "}
        می‌آیند. برای مصرف نهایی از <bdi>stream_options.include_usage</bdi>{" "}
        استفاده کنید.
      </p>
      {!example && (
        <p>شناسه نمونه را پس از تخصیص مدل با شناسه مجاز جایگزین کنید.</p>
      )}
      {Object.entries(samples).map(([name, value]) => (
        <details key={name}>
          <summary>
            <bdi>{name}</bdi>
          </summary>
          <CopyButton text={value} label={"کپی کد " + name} />
          <pre dir="ltr">{value}</pre>
        </details>
      ))}
    </section>
  );
}
