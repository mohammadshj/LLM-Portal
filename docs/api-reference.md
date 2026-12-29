# مرجع API عمومی

پیشوند همهٔ مسیرها `https://portal.example.com/v1` است. در هر درخواست `Authorization: Bearer <PORTAL_API_KEY>` لازم است. بدنهٔ چت باید `Content-Type: application/json` داشته باشد. کلید را در query string نفرستید. [OpenAPI 3.1](api-openapi.json) · [مجموعهٔ Postman](api-postman.json)

| روش | مسیر | خروجی |
| --- | --- | --- |
| GET | /models | فهرست مدل‌های مؤثر همان کلید |
| GET | /models/{model_id} | یک مدل همراه شناسهٔ عمومی و مالک portal |
| POST | /chat/completions | پاسخ متنی JSON یا جریان SSE |
| GET | /usage | آمار چت همان کلید، شامل daily، monthly و models |
| GET | /balance | موجودی مشترک و ماندهٔ کلید به ریال |
| GET | /key/info | نام، شناسهٔ پوشیده، وضعیت، زمان‌ها، ثانیهٔ باقی‌مانده، سهمیه‌ها و مدل‌ها |

نمونهٔ فهرست مدل‌ها

```json
{"object":"list","data":[{"id":"model-12","object":"model","created":1780000000,"owned_by":"portal"}]}
```

فیلد created زمان ایجاد رکورد عمومی در پورتال به ثانیهٔ یونیکس است. برای مدل‌های قبلی، زمان افزودن این مشخصه هنگام ارتقا ثبت می‌شود. تاریخ تولید مدل در سرویس بیرونی از این مقدار قابل استنتاج نیست.

برای گزارش مصرف می‌توان از `/usage?from=2026-01-01&to=2026-01-31` استفاده کرد. دو سر بازه شامل می‌شوند و تاریخ بر حسب روز میلادی در تهران تفسیر می‌شود. بدون تاریخ همهٔ سوابق موجود خوانده می‌شود. `requests` تعداد چت‌های ثبت‌شده، `successful` تعداد موفق، `failed` ناموفق یا لغوشده، `inputs` و `outputs` جمع توکن‌های معلوم، `tokens` جمع کل‌های معلوم و `cost_rial` جمع هزینه است. GETهای مدیریتی و احراز هویت ردشده در مصرف چت وارد نمی‌شوند.

در balance، پیشوند credit مربوط به حساب و key مربوط به کلید است. مقادیر limit، used، reserved، remaining و available بر حسب ریال‌اند. مقدار `key_remaining_rial` برای کلید بدون سقف تهی است. `effective_available_rial` مبلغ قابل استفادهٔ فعلی است. [جزئیات محاسبه](api-billing.md)

## ارسال پیام

```json
{
  "model":"model-12",
  "messages":[
    {"role":"system","content":"کوتاه پاسخ بده."},
    {"role":"user","content":"پایتخت ایران کجاست؟"}
  ],
  "max_completion_tokens":64,
  "stream":false
}
```

- model و messages الزامی هستند. هر پیام دقیقاً role و content متنی غیرخالی می‌گیرد. نقش‌های system، user و assistant مجازند. تاریخچهٔ هر نوبت را خودتان بفرستید.
- از max_tokens یا max_completion_tokens استفاده کنید. هم‌زمان مجاز نیستند. نام پارامتر ارسالی به سرویس را تنظیمات مدل تعیین می‌کند.
- temperature بین صفر و ۲، top_p بین صفر و ۱ و frequency_penalty و presence_penalty بین منفی ۲ و مثبت ۲ هستند. seed عدد صحیح علامت‌دار ۶۴ بیتی است. stop یک رشته یا فهرست ۱ تا ۴ رشتهٔ غیرخالی تا ۲۵۶ نویسه است.
- response_format فقط آبجکتی با type برابر text یا json_object است. قابلیت‌های اعلام‌شدهٔ مدل بررسی می‌شوند. در نبود فهرست قطعی قابلیت‌ها، پذیرش پارامترهای مجاز به قرارداد ارائه‌دهنده وابسته است. رد درخواست در سرویس با خطای عمومی ارائه‌دهنده گزارش می‌شود.
- stream مقدار بولی است. فقط برای جریان، `"stream_options":{"include_usage":true}` مجاز است. فیلدهای اضافی از جمله URL، ابزار، سرآیند و اعتبارنامه پذیرفته نمی‌شوند.

نمونهٔ پاسخ با مصرف گزارش‌شده

```json
{
  "id":"chatcmpl-example","object":"chat.completion","created":1780000000,"model":"model-12",
  "choices":[{"index":0,"message":{"role":"assistant","content":"تهران"},"finish_reason":"stop"}],
  "usage":{"prompt_tokens":22,"completion_tokens":2,"total_tokens":24}
}
```

در صورت گزارش، `prompt_tokens_details.cached_tokens` و `completion_tokens_details.reasoning_tokens` نیز می‌آیند. مصرف غایب یا بخش نامعلوم آن null است. مقادیر تخمینی دفتر به جای گزارش ارائه‌دهنده در پاسخ قرار نمی‌گیرند.

جریان با `Content-Type: text/event-stream` و رویدادهای جداشده با دو خط جدید ارسال می‌شود. هر رویداد عادی دارای شناسهٔ یکسان، object برابر chat.completion.chunk و choices شامل delta است. ابتدا نقش assistant، سپس قطعات content و در انتها finish_reason برابر stop یا length می‌آید. در صورت درخواست مصرف، رویداد آخر choices خالی و usage دارد. پایان جریان `data: [DONE]` است. هنگام خطا بعد از شروع SSE، یک رویداد error می‌آید. HTTP اولیهٔ ۲۰۰ دیگر قابل تغییر نیست. ستون وضعیت گزارش خطای نهایی پردازش را نشان می‌دهد.

## خطا

```json
{"error":{"message":"Invalid api key","type":"authentication_error","param":null,"code":"invalid_api_key"}}
```

| وضعیت | علت و اقدام |
| --- | --- |
| 400، 413 | invalid_json، invalid_request_error، unsupported_parameter، context_length_exceeded یا payload_too_large. پارامترها و طول ورودی را اصلاح کنید. |
| 401 | invalid_api_key، expired_api_key، revoked_api_key. کلید و تاریخ را بررسی کنید. |
| 403 | account_disabled، api_key_disabled، api_key_scheduled، api_key_suspended، ip_not_allowed یا model_access_denied. مجوز و شبکه را بررسی کنید. |
| 404، 405 | مدل یا مسیر پیدا نشده یا روش نادرست است. |
| 409 | request_conflict. تنظیم در حین پذیرش تغییر کرده یا مهلت گذشته است. |
| 429 | rate_limit_exceeded، token_limit_exceeded، concurrency_limit_exceeded، insufficient_quota یا spending_limit_exceeded. Retry-After بر حسب ثانیه است. کمبود اعتبار به شارژ یا تغییر سقف نیاز دارد. |
| 500، 502، 503، 504 | internal_error، provider_error، service_unavailable یا provider_timeout. شناسهٔ درخواست را برای مدیر ثبت و پیش از تکرار مصرف را بررسی کنید. |
