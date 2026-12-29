# اتصال به درگاه

در محیط برنامه `PORTAL_BASE_URL` را مانند `https://portal.example.com/v1` بدون اسلش پایانی و `PORTAL_API_KEY` را از مخزن اسرار تنظیم کنید. شناسهٔ مجاز را از GET models بخوانید و در `PORTAL_MODEL` قرار دهید. نمونه‌های چت می‌توانند هزینه داشته باشند.

## Python با OpenAI SDK

```python
import os
from openai import OpenAI

client = OpenAI(base_url=os.environ["PORTAL_BASE_URL"],
                api_key=os.environ["PORTAL_API_KEY"], max_retries=0)
print([m.id for m in client.models.list().data])
args = dict(model=os.environ["PORTAL_MODEL"],
            messages=[{"role":"user", "content":"سلام"}])
result = client.chat.completions.create(**args)
print(result.choices[0].message.content, result.usage)

with client.chat.completions.create(**args, stream=True,
        stream_options={"include_usage":True}) as stream:
    for event in stream:
        if event.choices:
            print(event.choices[0].delta.content or "", end="", flush=True)
        elif event.usage:
            print(event.usage)
```

دو فراخوانی بالا مستقل هستند. اگر فقط استریم لازم است، فراخوانی نخست چت را حذف کنید.

## Python با httpx

```python
import os, httpx
headers = {"Authorization": "Bearer " + os.environ["PORTAL_API_KEY"]}
with httpx.Client(base_url=os.environ["PORTAL_BASE_URL"]+"/", headers=headers, timeout=180) as client:
    for path in ["models", "balance", "usage", "key/info"]:
        r = client.get(path)
        r.raise_for_status()
        print(r.json())
```

## Node.js

```js
import OpenAI from "openai";
const client = new OpenAI({
  baseURL: process.env.PORTAL_BASE_URL,
  apiKey: process.env.PORTAL_API_KEY,
  maxRetries: 0
});
const result = await client.chat.completions.create({
  model: process.env.PORTAL_MODEL,
  messages: [{role: "user", content: "سلام"}]
});
console.log(result.choices[0].message.content);
```

## cURL

```sh
curl -sS "$PORTAL_BASE_URL/models" -H "Authorization: Bearer $PORTAL_API_KEY"
curl -N "$PORTAL_BASE_URL/chat/completions" \
  -H "Authorization: Bearer $PORTAL_API_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"model-12","messages":[{"role":"user","content":"سلام"}],"stream":true}'
```

شناسهٔ model-12 صرفاً نمونه است. در میزبان مشترک از نمایش مقدار سرآیند در فهرست پردازش‌ها و خروجی verbose جلوگیری کنید.

## ابزارها

- در Postman [مجموعه](api-postman.json) را Import و baseUrl و model_id را تنظیم کنید. PORTAL_API_KEY را متغیر محلی محرمانه بگذارید و در خروجی مجموعه ذخیره نکنید.
- در n8n از HTTP Request با POST و مسیر کامل chat/completions استفاده کنید. احراز هویت را Bearer Auth از Credential تنظیم و در JSON همان model و messages را بفرستید. برای پاسخ JSON، stream را false بگذارید. ذخیرهٔ محتوای اجرای Workflow را مطابق سیاست شرکت محدود کنید.
- در Open WebUI اتصال سازگار با OpenAI را با نشانی پایهٔ شامل v1 و کلید همان کاربر تنظیم کنید. فهرست مدل‌ها را تازه کنید. اتصال اشتراکی هزینه را به مالک کلید منظور می‌کند. قابلیت‌های ارسال تصویر و ابزار و پارامترهای اضافی را خاموش کنید.
