# گزارش تحویل درگاه API

توسعه روی شاخهٔ `feature/portal-catalog-and-chat` از نقطهٔ `10676d0` انجام شد. تغییر محلی قبلی `.gitignore` خارج از commitها ماند. هیچ تغییری در شاخهٔ اصلی، سرویس‌های نصب جاری یا تنظیمات شبکهٔ شرکت انجام نشد.

## نتیجهٔ قابل استفاده

- [درگاه متنی OpenAI و معماری](api-gateway.md)، [صدور، دریافت یک‌باره و مدیریت کلید](api-key-management.md)، [مرجع عمومی](api-reference.md) و [اجرای SDK](api-examples.md)
- [اعتبار مشترک و گزارش‌ها](api-billing.md)، [تنظیمات امنیت](api-security.md)، [فرمان‌های ارتقا، راه‌اندازی، آزمون و بازگشت](api-deployment.md)
- [قرارداد OpenAPI](api-openapi.json) و [مجموعهٔ Postman](api-postman.json)

## نقشهٔ فایل‌ها

| حوزه | فایل‌های افزوده |
| --- | --- |
| backend/portal/gateway | `__init__.py`، `models.py`، `auth.py`، `management.py`، `accounting.py`، `routing.py`، `completion.py`، `public.py`، `urls.py`، `errors.py`، `panel.py`، `reports.py` |
| backend/portal | `migrations/0026_gateway.py`، `migrations/0027_gateway_retention.py`، `migrations/0028_gateway_model_created.py`، `management/commands/purge_api_metadata.py`، `test_gateway.py`، `test_gateway_sdk.py` |
| frontend/src/gateway | `Guide.tsx`، `KeyEditor.tsx`، `Keys.tsx`، `MyKeys.tsx`، `Policy.tsx`، `Reports.tsx`، `shared.tsx`، `dates.ts`، `gateway.css` |
| آزمون و مستندات | `frontend/tests/gateway.test.mjs`، `tests/browser/gateway.cjs`، این گزارش و فایل‌های پیوندشدهٔ بالا در docs |

| حوزه | فایل‌های تغییرکرده |
| --- | --- |
| backend/config | `settings.py`، `urls.py` |
| backend/portal | `admin.py`، `models.py`، `urls.py`، `billing.py`، `billing_reports.py`، `services.py`، `operations_admin.py`، `providers.py`، `management/commands/audit_billing.py` |
| frontend/src | `main.tsx`، `AppShell.tsx`، `Sidebar.tsx`، `UsageReport.tsx`، `admin/AdminLayout.tsx`، `admin/Overview.tsx`، `admin/People.tsx`، `admin/Posting.tsx`، `admin/common.tsx` |
| زیرساخت و راهنما | `.env.example`، `compose.yaml`، `deploy/nginx.conf`، `README.md`، `tests/browser/README.md`، `tests/browser/admin.cjs` |

## شواهد آزمون

- PostgreSQL 17 در شبکهٔ جدا با دادهٔ آزمایشی استفاده شد. پایگاه تازه در مجموعهٔ Django ساخته شد. در آزمون ارتقا، از وضعیت ۰۰۲۵ یک کاربر، Account با ۵۰۰ ریال اعتبار، اتصال، مدل، مجوز، گفتگو، پیام و سند grant ساخته شد. پس از اجرای ۰۰۲۶ تا ۰۰۲۸، داده‌های قبلی، مانده و خالی بودن ارتباط API در سند قبلی کنترل شدند. audit_billing بدون اختلاف بود.
- تمام ۲۱۶ تست Django شامل ۲۱ تست درگاه با کتابخانه‌های اختیاری نصب‌شده گذشتند. اولین اجرای مبنا با حالت آفلاین اجباری یک شکست داشت. اجرای کامل با تنظیم پیش‌فرض کشف مدل انجام شد. تست‌ها از قفل و تراکنش مستقل برای رقابت دریافت کلید، رزرو وب و API، سهمیه و تسویه استفاده کردند. تطبیق مالی، بازیابی، تغییر نرخ، دادهٔ ناقص، اعتبارنامه، محدودیت IP و گزارش‌ها بررسی شدند.
- دو آزمون OpenAI Python SDK نسخهٔ ۲٫۱۵٫۰ به Uvicorn محلی و HTTP Server ساختگی وصل شدند. ساختار پاسخ، درخواست چندمرحله‌ای، مصرف SSE، خطای SDK و آزادسازی رزرو هنگام قطع واقعی کلاینت بررسی شدند.
- ۳۰ تست Node موفق بودند. TypeScript strict، ساخت Vite، ساخت imageهای backend و web، کنترل Compose، آزمون Nginx، بررسی تغییرات مهاجرت و Ruff روی درگاه موفق بودند.
- Playwright با Edge و Nginx و دو Worker، صفحهٔ خالی، کلید منقضی، خطای CIDR، تاریخ شمسی، دسترسی منتخب، ایجاد، جست‌وجو، ویرایش، تمدید، تعلیق، فعال‌سازی، دریافت یک‌باره، نبود نمایش مجدد، کپی نشانی و کد، درخواست SSE به سرویس محلی، داشبورد و ابطال را آزمود. نماهای روشن و تاریک و عرض موبایل و دسکتاپ بررسی شدند.
- قرارداد OpenAPI با openapi-spec-validator و خواندن هفت درخواست با کتابخانهٔ postman-collection آزموده شد. برنامهٔ دسکتاپ Postman، n8n، Open WebUI و کلاینت JavaScript در برابر سرور واقعی اجرا نشدند.

آزمون‌های مرورگر کاتالوگ و پنل مدیریت قبلی هم گذشتند. در پنل مدیریت، آزمون تعرفه مقدار ستون ورودی را کنترل می‌کند تا یکسان بودن تعرفهٔ کش و ورودی باعث خطای انتخاب چند سلول نشود. سایر سناریوهای مستقل مرورگر اجرا نشدند.

## مرز آزمون

هیچ درخواست واقعی یا هزینه‌دار به سرویس بیرونی ارسال نشد. آزمون بار در مقیاس عملیاتی، TLS دامنهٔ شرکت، سیاست IP خروجی و بازیابی از پشتیبان عملیاتی در این محیط انجام نشدند. تنظیمات درگاه به صورت پیش‌فرض خاموش است. Redis استفاده نشده است. توقف پایگاه داده دسترسی جایگزین بدون سهمیه ایجاد نمی‌کند. متغیر محیط جدید `GATEWAY_TRUSTED_PROXIES` فقط برای اعتماد به همتای مستقیم IP استفاده می‌شود. هیچ وابستگی اجرایی جدیدی به manifest برنامه اضافه نشده است.
