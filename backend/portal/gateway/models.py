import uuid

from django.conf import settings
from django.core.validators import MinValueValidator, MaxValueValidator
from django.db import models
from django.utils import timezone

from ..models import PriceSnapshot


class GatewaySettings(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    enabled = models.BooleanField("فعال", default=False)
    base_url = models.URLField("نشانی عمومی شامل /v1", blank=True)
    default_days = models.PositiveIntegerField(
        "اعتبار پیش‌فرض به روز", default=30, validators=[MinValueValidator(1)]
    )
    max_days = models.PositiveIntegerField(
        "حداکثر اعتبار به روز",
        default=365,
        validators=[MinValueValidator(1), MaxValueValidator(3650)],
    )
    warning_days = models.PositiveIntegerField(
        "هشدار انقضا به روز", default=7, validators=[MaxValueValidator(3650)]
    )
    rpm = models.PositiveIntegerField(default=30, validators=[MinValueValidator(1)])
    tpm = models.PositiveIntegerField(default=60000, validators=[MinValueValidator(1)])
    concurrency = models.PositiveIntegerField(
        "هم‌زمانی", default=2, validators=[MinValueValidator(1)]
    )
    limit_rial = models.PositiveBigIntegerField(
        "سقف پیش‌فرض به ریال", null=True, blank=True
    )
    max_messages = models.PositiveIntegerField(
        "تعداد پیام",
        default=128,
        validators=[MinValueValidator(1), MaxValueValidator(1000)],
    )
    max_bytes = models.PositiveIntegerField(
        "حجم درخواست به بایت",
        default=262144,
        validators=[MinValueValidator(1), MaxValueValidator(1048576)],
    )
    timeout = models.PositiveIntegerField(
        "مهلت به ثانیه",
        default=180,
        validators=[MinValueValidator(1), MaxValueValidator(600)],
    )
    retention_days = models.PositiveIntegerField(
        "نگهداری درخواست‌های فاقد سند مالی به روز",
        default=90,
        validators=[MinValueValidator(1), MaxValueValidator(3650)],
    )

    class Meta:
        verbose_name = verbose_name_plural = "تنظیمات درگاه API"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(id=1), name="one_gateway_settings"
            )
        ]

    @classmethod
    def current(cls):
        return cls.objects.first() or cls()

    def clean(self):
        from django.core.exceptions import ValidationError
        from urllib.parse import urlsplit

        if self.default_days and self.max_days and self.default_days > self.max_days:
            raise ValidationError("مدت پیش‌فرض بیشتر از حد مجاز است.")
        if (
            (self.rpm or 0) > 100000
            or (self.tpm or 0) > 2000000000
            or (self.concurrency or 0) > 1000
            or (self.limit_rial or 0) > 10**15
        ):
            raise ValidationError("سقف پیش‌فرض از محدوده مجاز کلید بیشتر است.")
        if self.base_url:
            parsed = urlsplit(self.base_url)
            if (
                parsed.scheme != "https"
                or parsed.path.rstrip("/") != "/v1"
                or parsed.username
                or parsed.query
                or parsed.fragment
            ):
                raise ValidationError("نشانی امن https با مسیر /v1 وارد کنید.")


class APIKey(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="api_keys"
    )
    name = models.CharField(max_length=100)
    description = models.CharField(max_length=500, blank=True)
    digest = models.CharField(max_length=64, blank=True, editable=False)
    suffix = models.CharField(max_length=4, blank=True, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    starts_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField(db_index=True)
    revealed_at = models.DateTimeField(null=True)
    last_used_at = models.DateTimeField(null=True)
    enabled = models.BooleanField(default=True)
    suspended = models.BooleanField(default=False)
    revoked_at = models.DateTimeField(null=True)
    revoked_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    revoke_reason = models.CharField(max_length=240, blank=True)
    restricted = models.BooleanField(default=False)
    allowed_models = models.ManyToManyField("LanguageModel", blank=True)
    limit_rial = models.PositiveBigIntegerField(null=True)
    spent_rial = models.PositiveBigIntegerField(default=0)
    held_rial = models.PositiveBigIntegerField(default=0)
    rpm = models.PositiveIntegerField(default=30)
    tpm = models.PositiveIntegerField(default=60000)
    concurrency = models.PositiveIntegerField(default=2)
    networks = models.JSONField(default=list)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(expires_at__gt=models.F("starts_at")),
                name="key_valid_interval",
            ),
            models.CheckConstraint(
                condition=models.Q(rpm__gt=0, tpm__gt=0, concurrency__gt=0),
                name="key_positive_limits",
            ),
            models.CheckConstraint(
                condition=models.Q(limit_rial__isnull=True)
                | models.Q(
                    limit_rial__gte=models.F("spent_rial") + models.F("held_rial")
                ),
                name="key_covers_usage",
            ),
        ]

    @property
    def masked(self):
        return f"sk-portal-{self.public_id.hex[:8]}…{self.suffix}"

    def state(self, now):
        if self.revoked_at:
            return "revoked"
        if self.expires_at <= now:
            return "expired"
        if self.suspended:
            return "suspended"
        if not self.enabled or not self.user.is_active:
            return "disabled"
        if self.starts_at > now:
            return "scheduled"
        return "active"

    def __str__(self):
        return self.masked


class APIKeyAuditLog(models.Model):
    key = models.ForeignKey(APIKey, on_delete=models.PROTECT, related_name="history")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)
    action = models.CharField(max_length=24)
    changes = models.JSONField(default=dict)


class APIRequest(PriceSnapshot):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    key = models.ForeignKey(APIKey, on_delete=models.PROTECT, related_name="requests")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    model = models.ForeignKey("LanguageModel", null=True, on_delete=models.PROTECT)
    public_model = models.CharField(max_length=100, blank=True)
    provider = models.ForeignKey("ModelConnection", null=True, on_delete=models.PROTECT)
    endpoint = models.CharField(max_length=32)
    started_at = models.DateTimeField(default=timezone.now, db_index=True)
    finished_at = models.DateTimeField(null=True)
    lease_until = models.DateTimeField(null=True)
    duration_ms = models.PositiveBigIntegerField(null=True)
    first_token_ms = models.PositiveBigIntegerField(null=True)
    status = models.CharField(max_length=12, default="running")
    http_status = models.PositiveSmallIntegerField(null=True)
    error_code = models.CharField(max_length=48, blank=True)
    streaming = models.BooleanField(default=False)
    input_tokens = models.PositiveIntegerField(null=True)
    output_tokens = models.PositiveIntegerField(null=True)
    total_tokens = models.PositiveBigIntegerField(null=True)
    cached_input_tokens = models.PositiveIntegerField(null=True)
    reasoning_tokens = models.PositiveIntegerField(null=True)
    input_bound = models.PositiveIntegerField(default=0)
    reserved_tokens = models.PositiveBigIntegerField(default=0)
    rate_tokens = models.PositiveBigIntegerField(default=0)
    input_price_snapshot_rial = models.PositiveBigIntegerField(null=True)
    output_price_snapshot_rial = models.PositiveBigIntegerField(null=True)
    estimated_rial = models.PositiveBigIntegerField(default=0)
    reserved_credit_rial = models.PositiveBigIntegerField(default=0)
    cost_rial = models.PositiveBigIntegerField(null=True)
    billing_status = models.CharField(max_length=16, default="none")
    billing_source = models.CharField(max_length=16, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["key", "started_at"]),
            models.Index(fields=["user", "started_at"]),
            models.Index(fields=["status", "lease_until"]),
            models.Index(fields=["key", "status"]),
        ]
