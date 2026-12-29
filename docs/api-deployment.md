# راه‌اندازی و ارتقای درگاه

نصب تازه را با [راهنمای اصلی](../README.md) شروع کنید. برای ارتقا از همان پروژهٔ Compose، پایگاه PostgreSQL و volumeهای قبلی استفاده کنید. درگاه پیش از تنظیم مدیر خاموش است. در صورت استفاده از توکنایزر آفلاین، تنظیم build و mount قبلی را حفظ کنید.

## ارتقا

۱. ترافیک جدید را متوقف و برای اتمام پردازش‌های باز صبر کنید. از پایگاه، رسانه‌های خصوصی، فایل محیط و کلیدهای رمزگذاری با روش مصوب شرکت پشتیبان قابل بازیابی بگیرید. بازیابی را روی یک نمونهٔ جدا امتحان کنید. از حذف volume خودداری کنید.

۲. از ریشهٔ مخزن نسخه‌ها را هماهنگ کنید.

```sh
docker compose config --quiet
docker compose build backend cleanup exchange-rate-worker web
docker compose stop web backend cleanup exchange-rate-worker
docker compose up -d db
docker compose run --rm backend python manage.py migrate --noinput
docker compose run --rm backend python manage.py showmigrations portal
docker compose run --rm backend python manage.py collectstatic --noinput
docker compose run --rm backend python manage.py check
docker compose run --rm backend python manage.py recover_reservations
docker compose run --rm backend python manage.py audit_billing
docker compose up -d backend cleanup exchange-rate-worker web
docker compose exec web nginx -t
```

۳. مهاجرت ۰۰۲۶ جداول کلید، درخواست، سابقه، تنظیمات، جدول رابطهٔ مدل‌های منتخب، نام مستعار مدل و ارتباط اختیاری دفتر را اضافه می‌کند. مقدار ارتباط در دفتر قبلی تهی است. ۰۰۲۷ مدت نگهداری سوابق غیرمالی را اضافه می‌کند. پاک‌سازی روزانه فقط درخواست پایان‌یافتهٔ بدون سند و فاقد عملیات مالی را حذف می‌کند. گزارش ردهای قدیمی‌تر از این پنجره کامل نیست. درخواست‌های دارای سند، تراکنش‌ها و تاریخچه حذف نمی‌شوند.

مهاجرت ۰۰۲۸ زمان ایجاد رکورد مدل در API را اضافه می‌کند. برای مدل‌های موجود زمان مهاجرت ثبت می‌شود.

۴. HTTPS، مجوز IP خروجی شرکت، اعتبارنامهٔ Backend، مجوز کاربران، دسترسی مدل، تعرفه، نرخ ارز و پشتیبان‌گیری را کنترل کنید. صفحهٔ `/settings/system/` را باز و درگاه را فعال کنید. قبل از باز کردن ترافیک اصلی با کلید آزمایشی، GET models، دریافت گزارش و ابطال را امتحان کنید. ارسال چت واقعی هزینه دارد.

## تنظیمات

| محل | تنظیم | پیش‌فرض و اثر |
| --- | --- | --- |
| محیط | GATEWAY_TRUSTED_PROXIES | متغیر جدید، خالی. IP یا CIDR همتای مستقیم با ویرگول. [سیاست IP](api-security.md) |
| محیط | DJANGO_ALLOWED_HOSTS | نام میزبان‌های مجاز پورتال و API در فهرست بدون فاصله |
| محیط | CSRF_TRUSTED_ORIGINS | فقط مبدأهای HTTPS نشست پورتال |
| محیط | DJANGO_DEBUG و DJANGO_ALLOW_INSECURE_HTTP | در استقرار عملیاتی هر دو false |
| محیط | PORTAL_HTTP_BIND و PORTAL_HTTP_PORT | برای پراکسی روی میزبان 127.0.0.1 و 8080. مقدار اولیهٔ bind پروژه تمام رابط‌هاست. |
| محیط | LLM_CONNECT_TIMEOUT، LLM_READ_TIMEOUT، LLM_TOTAL_TIMEOUT | به ترتیب ۱۰، ۹۰، ۳۰۰ ثانیه. محدودیت‌های موجود همچنان اعمال می‌شوند. |
| پنل سامانه | نشانی پایه، فعال‌سازی | مبدأ مرورگر همراه v1، خاموش |
| پنل سامانه | پیش‌فرض، حداکثر و هشدار | ۳۰، ۳۶۵ و ۷ روز |
| پنل سامانه | RPM، TPM و هم‌زمانی | ۳۰، ۶۰۰۰۰ و ۲. سقف هزینه خالی است. |
| پنل سامانه | بدنه، تعداد پیام، مهلت | ۲۶۲۱۴۴ بایت، ۱۲۸ پیام و ۱۸۰ ثانیه. حد Nginx یک MiB و حداکثر مهلت قابل تنظیم ۶۰۰ ثانیه است. |
| پنل سامانه | نگهداری غیرمالی | ۹۰ روز |

Redis و وابستگی جدید برای اجرا لازم نیست. قفل و ظرفیت بین Workerها در PostgreSQL نگهداری می‌شوند. شمارنده‌ها را روی SQLite برای محیط عملیاتی اجرا نکنید.

## انتشار شبکه

دامنهٔ مشترک می‌تواند تمام ترافیک پورتال را از TLS به سرویس web برساند. برای محدود کردن اینترنت به مسیر عمومی، web را خصوصی نگه دارید. برای میزبان خارجی یک virtual host مجزا مطابق نمونهٔ زیر بسازید. این قطعه در لایهٔ TLS بیرونی است. نام دامنه، مسیر گواهی و مقصد را با استقرار واقعی تطبیق دهید. دسترسی مستقیم به پورت ۸۰۸۰ باید به لایهٔ مورد اعتماد محدود باشد. پنل فقط در virtual host داخلی و با محدودیت شبکه ارائه شود.

```nginx
server {
    listen 443 ssl;
    server_name api.example.com;
    ssl_certificate /etc/nginx/tls/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/key.pem;
    location ^~ /v1/ {
        access_log off;
        client_max_body_size 1m;
        proxy_pass http://127.0.0.1:8080/v1/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "";
        proxy_set_header Authorization $http_authorization;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For "";
        proxy_set_header Cookie "";
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 620s;
        gzip off;
    }
    location / { return 404; }
}
```

برای تشخیص IP در این چیدمان [تنظیم لایهٔ داخلی](api-security.md) ضروری است. محدودیت اولیهٔ Nginx برای هر IP برابر ۲۰ درخواست در ثانیه با burst برابر ۴۰ است. اشتراک IP یا NAT را در ظرفیت‌سنجی لحاظ کنید. پورتال زیر دامنهٔ جدا همچنان باید در نشانی پایهٔ پنل، دامنهٔ API را اعلام کند.

## بازگشت

ابتدا درگاه و مسیر بیرونی را ببندید. اجازه دهید تسویه‌ها تمام شوند. cleanup را برای بازیابی کارهای منقضی اجرا و audit_billing را بررسی کنید. برای رفع مشکل درگاه معمولاً خاموش‌ماندن آن کافی است. پس از ثبت مصرف API، حذف جداول جدید یا اجرای نسخهٔ قدیمی روی دفتر فعال می‌تواند ارتباط مالی را از بین ببرد. در بازگشت کامل، برنامه و پایگاه دادهٔ سازگار را از یک نقطهٔ پشتیبان بازیابی و رویدادهای مالی پس از آن را با مسئول مالی تطبیق دهید.

<a id="tests"></a>
## آزمون

روی شبکه و PostgreSQL موقت با متغیرهای مستقل و بدون اعتبارنامهٔ واقعی اجرا کنید. در حالت معمول، تست SDK در صورت نبود کتابخانه و تست توکنایزر در صورت نبود بستهٔ اختیاری رد می‌شوند. برای اجرای کامل در محیط تست جدا، پس از نصب requirements از این دستورات استفاده کنید.

```sh
cd backend
python -m pip install -r requirements.txt
python -m pip install openai==2.15.0 tokenizers==0.22.2
python manage.py makemigrations --check --dry-run
python manage.py test portal.test_gateway portal.test_gateway_sdk
python manage.py test
cd ../frontend
npm ci
node --test
npm run build
```

پایتون ۳٫۱۲ و Node ۲۴ با imageهای پروژه هماهنگ‌اند. نقش PostgreSQL آزمایش باید امکان ساخت پایگاه آزمایشی داشته باشد. تست SDK سرور Uvicorn و یک HTTP Server موقت روی loopback راه می‌اندازد. برای سناریوی مرورگر [راهنمای Playwright](../tests/browser/README.md) را بخوانید. تنظیمات تست کشف مدل را با LLM_DISCOVERY_REGISTRY_OFFLINE=false اجرا کنید. برای اعتبارسنجی OpenAPI دستور `openapi-spec-validator docs/api-openapi.json` با نسخهٔ ۰٫۷٫۲ قابل استفاده است.
