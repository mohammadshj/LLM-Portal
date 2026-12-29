import uuid
from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone

from . import connection_auth
from .capabilities import validate_overrides, validate_reasoning_overrides
from .thinking import CONTRACTS, POLICIES, validate_capabilities
from .validators import validate_connection_url, validate_key_env


class Account(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    allowed_models = models.ManyToManyField(
        "LanguageModel",
        blank=True,
        related_name="allowed_accounts",
        verbose_name="مدل‌های مجاز",
    )
    credit_limit_rial = models.PositiveBigIntegerField(default=0, editable=False)
    credit_used_rial = models.PositiveBigIntegerField(default=0, editable=False)
    credit_reserved_rial = models.PositiveBigIntegerField(default=0, editable=False)
    credit_version = models.PositiveBigIntegerField(default=0, editable=False)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    credit_limit_rial__gte=models.F("credit_used_rial")
                    + models.F("credit_reserved_rial")
                ),
                name="credit_covers_spend_and_holds",
            )
        ]

    token_limit = models.PositiveBigIntegerField(default=100000)
    tokens_used = models.PositiveBigIntegerField(default=0, editable=False)

    def __str__(self):
        return self.user.username


@receiver(post_save, sender=settings.AUTH_USER_MODEL)
def create_user_account(sender, instance, created, raw, using, **kwargs):
    if created and not raw:
        from .billing import initialize_account

        initialize_account(
            instance.pk, using, getattr(instance, "initial_credit_grant", None)
        )


@receiver(post_save, sender=Account)
def grant_default_models(sender, instance, created, raw, using, **kwargs):
    if created and not raw:
        instance.allowed_models.set(
            LanguageModel.objects.using(using).filter(default_for_new_accounts=True)
        )


class ModelConnection(models.Model):
    """One endpoint with either a sealed credential or an environment reference."""

    preset = models.SlugField(blank=True, editable=False)
    encrypted_key = models.TextField(blank=True, editable=False)
    credential_version = models.PositiveIntegerField(default=0, editable=False)

    name = models.CharField(max_length=100, unique=True, verbose_name="نام اتصال")
    base_url = models.URLField(
        max_length=500,
        validators=[validate_connection_url],
        verbose_name="آدرس پایهٔ API",
        help_text="آدرس کامل پایه، مثلاً https://api.example.com/v1؛ فقط سرویس‌های مورد اعتماد.",
    )
    api_key_env = models.CharField(
        max_length=100,
        blank=True,
        default="LLM_API_KEY",
        validators=[validate_key_env],
        verbose_name="نام متغیر کلید",
        help_text="فقط نام متغیر محیطی مانند LLM_SERVICE_API_KEY؛ برای سرویس بدون احراز هویت خالی بگذارید.",
    )
    enabled = models.BooleanField(default=True, verbose_name="فعال")

    auth_method = models.CharField(
        max_length=20,
        choices=connection_auth.METHODS,
        default="auto",
        verbose_name="روش احراز هویت",
    )
    custom_auth_header = models.CharField(
        max_length=64, blank=True, verbose_name="نام هدر سفارشی"
    )
    auth_detection = models.JSONField(default=dict, editable=False)

    discovery_type = models.CharField(
        max_length=16,
        default="compatible",
        choices=[
            ("compatible", "OpenAI-compatible"),
            ("openai", "OpenAI Chat Completions"),
            ("openrouter", "OpenRouter"),
            ("anthropic", "Anthropic"),
            ("gemini", "Gemini"),
            ("azure", "Azure OpenAI v1"),
            ("ollama", "Ollama"),
            ("lmstudio", "LM Studio"),
        ],
    )
    registry_provider = models.SlugField(
        blank=True,
        max_length=100,
        help_text="Provider ترجیحی برای تطبیق دقیق؛ برای درگاه چندارائه‌دهنده می‌توانید خالی بگذارید.",
    )
    sync_started_at = models.DateTimeField(null=True, editable=False)
    last_synced_at = models.DateTimeField(null=True, editable=False)
    sync_result = models.JSONField(default=dict, editable=False)

    streaming_enabled = models.BooleanField(
        default=True, verbose_name="ارسال درخواست جریانی"
    )

    class Meta:
        verbose_name = "اتصال سرویس مدل"
        verbose_name_plural = "اتصال‌های سرویس مدل"

    def clean(self):
        super().clean()
        if self.auth_method == "custom":
            connection_auth.validate_custom(self.custom_auth_header)
        validate_connection_url(self.base_url)
        if self.api_key_env:
            validate_key_env(self.api_key_env)
        self.base_url = self.base_url.rstrip("/")
        if self.encrypted_key:
            from .credentials import unseal

            if self.api_key_env:
                raise ValidationError("فقط یک منبع کلید مجاز است.")
            unseal(self)

    def __str__(self):
        return self.name


class LanguageModel(models.Model):
    public_alias = models.SlugField(
        "نام مستعار API", max_length=80, unique=True, null=True, blank=True
    )
    public_created_at = models.DateTimeField(default=timezone.now, editable=False)

    @property
    def public_id(self):
        return f"alias-{self.public_alias}" if self.public_alias else f"model-{self.pk}"

    pricing_currency = models.CharField(
        "نوع قیمت‌گذاری",
        choices=[("IRT", "تعرفه ثابت تومانی"), ("USD", "تعرفه شناور دلاری")],
        max_length=3,
        default="IRT",
    )
    input_price_per_million_usd = models.DecimalField(
        "ورودی دلاری هر میلیون",
        max_digits=18,
        decimal_places=8,
        null=True,
        blank=True,
        validators=[MinValueValidator(0)],
    )
    cached_input_price_per_million_usd = models.DecimalField(
        "ورودی کش‌شده دلاری هر میلیون",
        max_digits=18,
        decimal_places=8,
        null=True,
        blank=True,
        validators=[MinValueValidator(0)],
    )
    output_price_per_million_usd = models.DecimalField(
        "خروجی دلاری هر میلیون",
        max_digits=18,
        decimal_places=8,
        null=True,
        blank=True,
        validators=[MinValueValidator(0)],
    )
    markup_percent = models.DecimalField(
        "درصد افزوده فروش",
        max_digits=7,
        decimal_places=3,
        default=0,
        validators=[MinValueValidator(0), MaxValueValidator(1000)],
    )
    allowed_groups = models.ManyToManyField(
        "auth.Group",
        related_name="portal_models",
        blank=True,
        verbose_name="گروه‌های مجاز",
    )
    input_price_per_million_rial = models.PositiveBigIntegerField(
        null=True, blank=True, validators=[MaxValueValidator(10**12)]
    )
    cached_input_price_per_million_rial = models.PositiveBigIntegerField(
        null=True, blank=True, validators=[MaxValueValidator(10**12)]
    )
    output_price_per_million_rial = models.PositiveBigIntegerField(
        null=True, blank=True, validators=[MaxValueValidator(10**12)]
    )
    name = models.CharField(max_length=100)
    provider = models.CharField(
        max_length=20, choices=[("demo", "نمایشی"), ("openai", "OpenAI-compatible")]
    )
    connection = models.ForeignKey(
        ModelConnection,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="models",
        verbose_name="اتصال سرویس",
        help_text="برای مدل واقعی الزامی است؛ چند مدل می‌توانند یک اتصال داشته باشند.",
    )
    model_id = models.CharField(max_length=150)
    legacy_alias = models.BooleanField(default=False, editable=False)
    context_window = models.PositiveIntegerField(default=8192)
    max_output_tokens = models.PositiveIntegerField(default=512)
    enabled = models.BooleanField(default=True)
    default_for_new_accounts = models.BooleanField(
        default=False, verbose_name="مدل پیش‌فرض کاربران جدید"
    )

    adaptive_min_output = models.PositiveIntegerField(
        null=True,
        blank=True,
        verbose_name="حداقل خروجی تأییدشده برای کاهش سقف",
        help_text="فقط برای مدلی که سقف خروجی ارسالی را رعایت می‌کند. خالی یعنی رزرو کامل.",
        validators=[MinValueValidator(1)],
    )
    tokenizer_name = models.SlugField(
        blank=True, help_text="نام فایل tokenizer.json محلی و تأییدشده، بدون پسوند"
    )
    output_parameter = models.CharField(
        max_length=24,
        default="max_tokens",
        choices=[(p, p) for p in ("max_tokens", "max_completion_tokens")],
    )
    stream_usage_option = models.BooleanField(
        default=True,
        help_text="ارسال stream_options.include_usage در صورت پشتیبانی سرویس",
    )
    thinking_contract = models.CharField(
        max_length=16, default="none", choices=[(c, c) for c in CONTRACTS]
    )
    thinking_levels = models.JSONField(default=list, blank=True)
    thinking_default = models.CharField(max_length=32, blank=True)
    thinking_budgets = models.JSONField(
        default=dict,
        blank=True,
        help_text="نگاشت سطح به تعداد توکن برای قرارداد budget_tokens",
    )
    auto_thinking = models.BooleanField(
        default=False,
        verbose_name="استفاده از قرارداد استدلال کشف‌شده",
        help_text="برای استفاده از قرارداد و سطح‌های دستی این گزینه را بردارید.",
    )
    canonical_provider = models.SlugField(
        blank=True, max_length=100, verbose_name="ارائه‌دهندهٔ مرجع تأییدشده"
    )
    canonical_model = models.CharField(
        blank=True, max_length=200, verbose_name="شناسهٔ مرجع تأییدشده"
    )
    capability_reviewed_at = models.DateTimeField(null=True, editable=False)
    catalog_seen_at = models.DateTimeField(null=True, editable=False)
    probe_data = models.JSONField(default=dict, editable=False)
    metadata_overrides = models.JSONField(default=dict, blank=True, editable=False)
    missing_since = models.DateTimeField(null=True, editable=False)
    discovery_data = models.JSONField(default=dict, editable=False)
    reasoning_overrides = models.JSONField(default=dict, blank=True)
    capability_overrides = models.JSONField(
        default=dict,
        blank=True,
        validators=[validate_overrides],
        help_text='مثال: {"reasoning": false, "context_window": 8192}',
    )
    reasoning_policy = models.CharField(
        max_length=12, choices=POLICIES, default="hidden"
    )
    provider_output_limit = models.PositiveIntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1)],
        help_text="سقف خروجی مستند همین endpoint",
    )
    framing_tokens = models.PositiveIntegerField(
        default=32,
        validators=[MinValueValidator(32), MaxValueValidator(4096)],
        help_text="حاشیهٔ تخمین بایتی برای هر پیام و کل درخواست",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["connection", "model_id"],
                condition=models.Q(legacy_alias=False, connection__isnull=False),
                name="unique_connection_catalog_model",
            )
        ]

    def clean(self):
        super().clean()
        if self.pricing_currency == "USD" and (
            None
            in (self.input_price_per_million_usd, self.output_price_per_million_usd)
            or self.input_price_per_million_rial is not None
            or self.cached_input_price_per_million_rial is not None
            or self.output_price_per_million_rial is not None
        ):
            raise ValidationError(
                "هر دو تعرفه دلاری لازم‌اند و تعرفه ثابت باید خالی باشد."
            )
        if bool(self.canonical_provider) != bool(self.canonical_model):
            raise ValidationError("ارائه‌دهنده و شناسهٔ مرجع را با هم تعیین کنید.")
        if self.connection_id:
            same_id = LanguageModel.objects.filter(
                connection_id=self.connection_id, model_id=self.model_id
            )
            if (
                same_id.exclude(pk=self.pk).exists()
                and not same_id.filter(pk=self.pk).exists()
            ):
                raise ValidationError(
                    {"model_id": "این شناسه قبلاً در همین اتصال ثبت شده است."}
                )
        if (
            self.adaptive_min_output
            and self.max_output_tokens
            and self.adaptive_min_output > self.max_output_tokens
        ):
            raise ValidationError(
                {"adaptive_min_output": "حداقل خروجی از سقف خروجی مدل بیشتر است."}
            )
        validate_overrides(self.capability_overrides)
        validate_capabilities(self)
        validate_reasoning_overrides(self)
        if self.provider == "openai" and not self.connection_id:
            raise ValidationError(
                {"connection": "برای مدل واقعی یک اتصال سرویس انتخاب کنید."}
            )
        if self.provider == "demo" and self.connection_id:
            raise ValidationError(
                {"connection": "مدل نمایشی به اتصال سرویس نیاز ندارد."}
            )

    def __str__(self):
        return self.name


class SyncHistory(models.Model):
    connection = models.ForeignKey(
        ModelConnection, on_delete=models.CASCADE, related_name="sync_history"
    )
    started_at = models.DateTimeField()
    finished_at = models.DateTimeField(auto_now_add=True)
    summary = models.JSONField()


class RegistrySnapshot(models.Model):
    version = models.CharField(max_length=64, blank=True, editable=False)
    provider_id = models.SlugField(max_length=100, primary_key=True)
    fetched_at = models.DateTimeField()
    models = models.JSONField()


class Conversation(models.Model):
    pinned = models.BooleanField(default=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    title = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]


class ExchangeRate(models.Model):
    base_currency = models.CharField(max_length=3, default="USD")
    quote_currency = models.CharField(max_length=3, default="IRR")
    rate_rial_per_usd = models.DecimalField(max_digits=18, decimal_places=5)
    source = models.CharField(max_length=64)
    source_symbol = models.CharField(max_length=24, default="USD_IRR_FREE")
    source_timestamp = models.DateTimeField()
    source_checked_at = models.DateTimeField(null=True)
    source_published_at = models.DateTimeField(null=True, unique=True)
    fetched_at = models.DateTimeField(default=timezone.now)
    created_at = models.DateTimeField(auto_now_add=True)
    is_manual = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True
    )
    reason = models.CharField(max_length=240, blank=True)
    valid_until = models.DateTimeField(null=True)
    requires_review = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(rate_rial_per_usd__gt=0), name="positive_usd_quote"
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(
                        is_manual=True,
                        valid_until__isnull=False,
                        created_by__isnull=False,
                        source_published_at__isnull=True,
                    )
                    | models.Q(
                        is_manual=False,
                        source_published_at__isnull=False,
                        source_checked_at__isnull=False,
                    )
                ),
                name="valid_quote_origin",
            ),
        ]

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ValidationError("نرخ ثبت‌شده قابل تغییر نیست.")
        kwargs["force_insert"] = True
        return super().save(*args, **kwargs)


class RateApproval(models.Model):
    rate = models.OneToOneField(ExchangeRate, on_delete=models.PROTECT)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)


class ExchangeState(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    automatic = models.ForeignKey(
        ExchangeRate, on_delete=models.PROTECT, related_name="+", null=True
    )
    manual = models.ForeignKey(
        ExchangeRate, on_delete=models.PROTECT, related_name="+", null=True
    )
    pending = models.ForeignKey(
        ExchangeRate, on_delete=models.PROTECT, related_name="+", null=True
    )
    previous = models.ForeignKey(
        ExchangeRate, on_delete=models.PROTECT, related_name="+", null=True
    )
    preferences = models.JSONField(default=dict)
    last_attempt = models.DateTimeField(null=True)
    last_success = models.DateTimeField(null=True)
    last_error = models.CharField(max_length=240, blank=True)
    errors = models.JSONField(default=list)
    lease = models.UUIDField(null=True)
    lease_until = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(id=1), name="one_exchange_state")
        ]


class PriceSnapshot(models.Model):
    cached_input_price_snapshot_rial = models.PositiveBigIntegerField(null=True)
    cached_input_price_usd_snapshot = models.DecimalField(
        max_digits=18, decimal_places=8, null=True
    )
    pricing_currency_snapshot = models.CharField(max_length=3, null=True)
    model_name_snapshot = models.CharField(max_length=100, null=True)
    input_price_usd_snapshot = models.DecimalField(
        max_digits=18, decimal_places=8, null=True
    )
    output_price_usd_snapshot = models.DecimalField(
        max_digits=18, decimal_places=8, null=True
    )
    markup_percent_snapshot = models.DecimalField(
        max_digits=7, decimal_places=3, null=True
    )
    exchange_rate = models.ForeignKey(
        ExchangeRate, on_delete=models.PROTECT, null=True, related_name="+"
    )
    exchange_rate_snapshot_rial = models.DecimalField(
        max_digits=18, decimal_places=5, null=True
    )
    exchange_rate_source_snapshot = models.CharField(max_length=64, null=True)
    exchange_rate_timestamp_snapshot = models.DateTimeField(null=True)

    class Meta:
        abstract = True


class Message(PriceSnapshot):
    @property
    def free_tariff(self):
        return (
            self.input_price_snapshot_rial == self.output_price_snapshot_rial == 0
            and self.cached_input_price_snapshot_rial in (None, 0)
        )

    feedback = models.CharField(
        max_length=4, blank=True, choices=[("up", "مفید"), ("down", "نامفید")]
    )
    cached_input_tokens = models.PositiveIntegerField(null=True, editable=False)
    limited_output_tokens = models.PositiveIntegerField(null=True, editable=False)
    conversation = models.ForeignKey(
        Conversation, on_delete=models.CASCADE, related_name="messages"
    )
    role = models.CharField(
        max_length=10, choices=[("user", "user"), ("assistant", "assistant")]
    )
    content = models.TextField()
    model = models.ForeignKey(
        LanguageModel, null=True, blank=True, on_delete=models.PROTECT
    )
    input_tokens = models.PositiveIntegerField(null=True, default=0)
    output_tokens = models.PositiveIntegerField(null=True, default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    reasoning_settings = models.JSONField(default=dict, blank=True)
    thinking_level = models.CharField(max_length=32, blank=True)
    reasoning_content = models.TextField(null=True)
    reasoning_origin = models.CharField(max_length=64, blank=True)
    reasoning_tokens = models.PositiveIntegerField(null=True)
    total_tokens = models.PositiveBigIntegerField(null=True)
    response_duration_ms = models.PositiveBigIntegerField(null=True, editable=False)

    # User rows are turns; each selected model gets a child row before dispatch.
    parent = models.ForeignKey(
        "self", null=True, on_delete=models.CASCADE, related_name="replies"
    )
    # User rows sharing a predecessor are immutable revisions of one logical turn.
    previous_turn = models.ForeignKey(
        "self",
        null=True,
        on_delete=models.RESTRICT,
        related_name="continuations",
    )
    selected_version = models.BooleanField(default=False)
    request_id = models.UUIDField(null=True)
    status = models.CharField(max_length=12, default="completed")
    error = models.CharField(max_length=240, blank=True)
    usage_source = models.CharField(max_length=12, default="none")
    reserved_credit_rial = models.PositiveBigIntegerField(default=0)
    input_price_snapshot_rial = models.PositiveBigIntegerField(null=True)
    output_price_snapshot_rial = models.PositiveBigIntegerField(null=True)
    cost_rial = models.PositiveBigIntegerField(null=True)
    billing_status = models.CharField(max_length=16, default="historical")
    billing_source = models.CharField(max_length=16, default="unknown")
    reserved_tokens = models.PositiveBigIntegerField(default=0)
    # Saved at admission so later model edits cannot change an in-flight budget.
    input_bound = models.PositiveIntegerField(default=0)
    lease_until = models.DateTimeField(null=True, db_index=True)
    cancel_requested = models.BooleanField(default=False)

    def elapsed_ms(self, at=None):
        if self.role == "assistant" and self.status == "running":
            elapsed = (at or timezone.now()) - self.created_at
            return max(0, elapsed // timedelta(milliseconds=1))
        return self.response_duration_ms

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(
                fields=["conversation"],
                condition=models.Q(
                    role="user", previous_turn__isnull=True, selected_version=True
                ),
                name="selected_root_per_chat",
            ),
            models.UniqueConstraint(
                fields=["previous_turn"],
                condition=models.Q(role="user", selected_version=True),
                name="selected_child_per_turn",
            ),
            models.UniqueConstraint(
                fields=["conversation"],
                condition=models.Q(role="user", status="running"),
                name="one_running_turn_per_chat",
            ),
            models.UniqueConstraint(
                fields=["conversation", "request_id"], name="unique_chat_request"
            ),
            models.UniqueConstraint(
                fields=["parent", "model"], name="unique_reply_model"
            ),
        ]


class ModelUsage(models.Model):
    """Aggregate counters survive message retention cleanup."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    model = models.ForeignKey(LanguageModel, on_delete=models.PROTECT)
    input_tokens = models.PositiveBigIntegerField(default=0)
    output_tokens = models.PositiveBigIntegerField(default=0)

    billed_rial = models.PositiveBigIntegerField(default=0)
    billed_requests = models.PositiveBigIntegerField(default=0)

    # Part of reported totals whose input/output breakdown was unavailable.
    unsplit_tokens = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "model"], name="unique_user_model_usage"
            )
        ]


class SystemSettings(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    enable_model_comparison = models.BooleanField(
        default=False, verbose_name="فعال‌سازی قابلیت مقایسه مدل‌ها"
    )

    class Meta:
        verbose_name = verbose_name_plural = "تنظیمات سامانه"
        constraints = [
            models.CheckConstraint(condition=models.Q(id=1), name="one_system_settings")
        ]

    @classmethod
    def comparison_enabled(cls):
        return cls.objects.filter(pk=1, enable_model_comparison=True).exists()

    def __str__(self):
        return self._meta.verbose_name


class BillingPolicy(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    default_credit_rial = models.PositiveBigIntegerField(default=0, editable=False)

    class Meta:
        verbose_name = verbose_name_plural = "اعتبار پیش‌فرض کاربران جدید"
        constraints = [
            models.CheckConstraint(condition=models.Q(id=1), name="one_billing_policy")
        ]

    def __str__(self):
        return self._meta.verbose_name


class PostingQuerySet(models.QuerySet):
    def update(self, **kwargs):
        raise ValidationError("برای اصلاح دفتر یک تراکنش جدید ثبت کنید.")

    def delete(self):
        raise ValidationError("حذف تراکنش مالی مجاز نیست.")


class CreditTransaction(PriceSnapshot):
    """Immutable posting and durable, content-free usage fact for a single model reply."""

    objects = PostingQuerySet.as_manager()
    api_request = models.OneToOneField("APIRequest", null=True, on_delete=models.PROTECT)

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ValidationError("برای اصلاح دفتر یک تراکنش جدید ثبت کنید.")
        kwargs["force_insert"] = True
        return super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("حذف تراکنش مالی مجاز نیست.")

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="credit_entries",
    )
    model = models.ForeignKey(LanguageModel, null=True, on_delete=models.PROTECT)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    kind = models.CharField(
        max_length=12,
        choices=[
            (k, k) for k in ("grant", "usage", "refund", "adjustment", "migration")
        ],
    )
    operation = models.CharField(max_length=12, blank=True)
    requested_rial = models.PositiveBigIntegerField(null=True)
    reference = models.CharField(max_length=100, unique=True)
    amount_rial = models.BigIntegerField()
    balance_after_rial = models.PositiveBigIntegerField()
    description = models.CharField(max_length=240, blank=True)
    refund_of = models.ForeignKey(
        "self", null=True, on_delete=models.PROTECT, related_name="refunds"
    )
    request_id = models.UUIDField(null=True)
    reply_id = models.PositiveBigIntegerField(null=True, unique=True)
    status = models.CharField(max_length=12, blank=True)
    source = models.CharField(max_length=16, blank=True)
    raw_cost_usd = models.DecimalField(max_digits=38, decimal_places=14, null=True)
    raw_cost_rial = models.PositiveBigIntegerField(null=True)
    input_price = models.PositiveBigIntegerField(null=True)
    output_price = models.PositiveBigIntegerField(null=True)
    reserved_rial = models.PositiveBigIntegerField(default=0)
    calculated_rial = models.PositiveBigIntegerField(null=True)
    uncovered_rial = models.PositiveBigIntegerField(default=0)
    cached_input_tokens = models.PositiveIntegerField(null=True, editable=False)
    input_tokens = models.PositiveIntegerField(null=True)
    output_tokens = models.PositiveIntegerField(null=True)
    reasoning_tokens = models.PositiveIntegerField(null=True)
    total_tokens = models.PositiveBigIntegerField(null=True)
    unsplit_tokens = models.PositiveBigIntegerField(default=0)

    class Meta:
        verbose_name = "تراکنش اعتبار"
        verbose_name_plural = "دفتر تراکنش‌های اعتبار"
        indexes = [
            models.Index(fields=["user", "model", "created_at"]),
            models.Index(fields=["kind", "created_at"]),
        ]


class ChatImage(models.Model):
    """Staged privately for a single owner, then bound to one conversation."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    conversation = models.ForeignKey(Conversation, null=True, on_delete=models.CASCADE)
    file = models.FileField(upload_to="chat-images/%Y/%m/%d")
    mime = models.CharField(max_length=16)
    width = models.PositiveIntegerField()
    height = models.PositiveIntegerField()
    size = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)


class MessageImage(models.Model):
    # Revisions can retain the original pixels without copying private files.
    message = models.ForeignKey(
        Message, on_delete=models.CASCADE, related_name="image_links"
    )
    image = models.ForeignKey(ChatImage, on_delete=models.CASCADE)
    position = models.PositiveSmallIntegerField()

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(
                fields=["message", "position"], name="unique_image_position"
            ),
            models.UniqueConstraint(
                fields=["message", "image"], name="unique_message_image"
            ),
        ]


from .gateway.models import APIKey, APIKeyAuditLog, APIRequest, GatewaySettings  # noqa: E402,F401
