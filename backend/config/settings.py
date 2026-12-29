import os
from ipaddress import ip_network
import json
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
BRAND_DIR = BASE_DIR / "brand"
if not BRAND_DIR.is_dir():
    BRAND_DIR = BASE_DIR.parent / "frontend/public/brand"
PORTAL_BRAND = json.loads((BRAND_DIR / "settings.json").read_text())
STATICFILES_DIRS = [("brand", BRAND_DIR)]
DEBUG = os.getenv("DJANGO_DEBUG", "false").lower() == "true"
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    raise ImproperlyConfigured("Set DJANGO_SECRET_KEY before starting Django.")
ALLOWED_HOSTS = os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
CSRF_TRUSTED_ORIGINS = [
    v for v in os.getenv("CSRF_TRUSTED_ORIGINS", "").split(",") if v
]
INSTALLED_APPS = [
    "config.apps.PortalAdminConfig",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "portal",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ]
        },
    }
]
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.getenv("POSTGRES_DB", "portal"),
        "USER": os.getenv("POSTGRES_USER", "portal"),
        "PASSWORD": os.getenv("POSTGRES_PASSWORD", ""),
        "HOST": os.getenv("POSTGRES_HOST", "localhost"),
        "PORT": os.getenv("POSTGRES_PORT", "5432"),
    }
}
# Explicit opt-in for local smoke tests only; production uses PostgreSQL.
if os.getenv("PORTAL_SQLITE_TEST") == "1":
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "local.sqlite3",
        }
    }
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": f"django.contrib.auth.password_validation.{name}"}
    for name in [
        "UserAttributeSimilarityValidator",
        "MinimumLengthValidator",
        "CommonPasswordValidator",
        "NumericPasswordValidator",
    ]
]
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication"
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 50,
}
LANGUAGE_CODE = "fa-ir"
TIME_ZONE = "Asia/Tehran"
USE_I18N = True
USE_TZ = True
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
SESSION_COOKIE_HTTPONLY = True
ALLOW_INSECURE_HTTP = os.getenv("DJANGO_ALLOW_INSECURE_HTTP", "false").lower() == "true"
SESSION_COOKIE_SECURE = not (DEBUG or ALLOW_INSECURE_HTTP)
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = 1800
SESSION_SAVE_EVERY_REQUEST = True
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
# Legacy endpoint is read only when migration 0003 creates the default connection.
# New endpoints live in ModelConnection; keys are resolved from the environment.
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")

# Seconds. The read timeout is the longest idle interval between upstream bytes.
LLM_CONNECT_TIMEOUT = float(os.getenv("LLM_CONNECT_TIMEOUT", "10"))
LLM_READ_TIMEOUT = float(os.getenv("LLM_READ_TIMEOUT", "90"))
LLM_TOTAL_TIMEOUT = float(os.getenv("LLM_TOTAL_TIMEOUT", "300"))

# Exact trusted origins for private/loopback catalog servers. Metadata and
# link-local destinations remain blocked even for a listed origin.
DISCOVERY_LOCAL_ORIGINS = frozenset(
    origin.strip().rstrip("/")
    for origin in os.getenv("LLM_DISCOVERY_LOCAL_ORIGINS", "").split(",")
    if origin.strip()
)

DISCOVERY_REGISTRY_OFFLINE = (
    os.getenv("LLM_DISCOVERY_REGISTRY_OFFLINE", "").lower() == "true"
)

# First key writes, all keys read. Deliberately independent of Django signing.
LLM_CREDENTIAL_KEYS = [
    k.strip() for k in os.getenv("LLM_CREDENTIAL_KEYS", "").split(",") if k.strip()
]

# Private upload volume. No public media URL or static route.
MEDIA_ROOT = os.getenv("MEDIA_ROOT", str(BASE_DIR / "private-media"))
STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
        "OPTIONS": {
            "file_permissions_mode": 0o600,
            "directory_permissions_mode": 0o700,
        },
    },
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


def image_limit(name, default, ceiling):
    value = int(os.getenv(name, str(default)))
    if not 1 <= value <= ceiling:
        raise ImproperlyConfigured(f"{name} must be between 1 and {ceiling}")
    return value


VISION_MAX_IMAGES = image_limit("VISION_MAX_IMAGES", 4, 12)
VISION_MAX_BYTES = image_limit("VISION_MAX_BYTES", 5242880, 10485760)
VISION_MAX_PIXELS = image_limit("VISION_MAX_PIXELS", 12000000, 20000000)
VISION_MAX_EDGE = image_limit("VISION_MAX_EDGE", 6144, 8192)
VISION_IMAGE_TOKENS = image_limit("VISION_IMAGE_TOKENS", 2048, 65536)
VISION_CONTEXT_BYTES = image_limit("VISION_CONTEXT_BYTES", 16777216, 33554432)
VISION_UPLOAD_HOURS = image_limit("VISION_UPLOAD_HOURS", 24, 168)

EXCHANGE_RATE_ENABLED = os.getenv("EXCHANGE_RATE_ENABLED", "true").lower() == "true"
GATEWAY_TRUSTED_PROXIES = tuple(
    ip_network(value.strip())
    for value in os.getenv("GATEWAY_TRUSTED_PROXIES", "").split(",")
    if value.strip()
)
EXCHANGE_RATE_DEFAULTS = {
    "refresh_seconds": int(os.getenv("EXCHANGE_RATE_REFRESH_SECONDS", "300")),
    "timeout_seconds": int(os.getenv("EXCHANGE_RATE_REQUEST_TIMEOUT_SECONDS", "10")),
    "publication_seconds": int(
        os.getenv("EXCHANGE_RATE_MAX_PUBLICATION_AGE_SECONDS", "5400")
    ),
    "change_percent": int(os.getenv("EXCHANGE_RATE_MAX_CHANGE_PERCENT", "20")),
}
