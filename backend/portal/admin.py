from django import forms
from django.contrib import admin, messages
from django.contrib.admin.helpers import ACTION_CHECKBOX_NAME
from django.contrib.admin.widgets import FilteredSelectMultiple
from django.db import transaction
from django.template.response import TemplateResponse
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import AdminUserCreationForm, UserChangeForm
from django.contrib.auth.models import User

from django.core.exceptions import PermissionDenied
from django.http import HttpResponseNotAllowed
from django.shortcuts import get_object_or_404, redirect
from django.urls import path, reverse
from django.utils import timezone
from django.utils.html import format_html, format_html_join

from .capabilities import (
    runtime_model,
    reasoning_evidence,
    capability_details,
    current_catalog,
)
from .reasoning_admin import TITLES
from .probe_admin import probe_view, reset_view
from . import billing
from .access_admin import cancel_turns, change_grants, by_balance, by_model_grant
from .admin_common import audit
from . import pricing
from .billing_admin import PriceForm, money_field, manage_credit, ledger_link
from django.db.models import Sum, Count, Max, Q
from .discovery import sync_models
from .discovery_http import DiscoveryError, ERRORS
from .models import Account, LanguageModel, ModelConnection, SystemSettings


def model_selection_field():
    return forms.ModelMultipleChoiceField(
        label="مدل‌های مجاز",
        queryset=LanguageModel.objects.order_by("name", "pk"),
        required=False,
        widget=FilteredSelectMultiple("مدل‌ها", False),
        help_text="انتخاب خالی فقط مجوزهای مستقیم را پاک می‌کند. مدیر کل به همهٔ مدل‌های فعال دسترسی دارد.",
    )


class PortalUserFields(forms.Form):
    allowed_models = model_selection_field()

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        models = (
            self.instance.account.allowed_models.all()
            if self.instance.pk
            else LanguageModel.objects.filter(default_for_new_accounts=True)
        )
        self.initial["allowed_models"] = models.values_list("pk", flat=True)

    role = forms.ChoiceField(
        label="نقش",
        choices=[("user", "User — کاربر"), ("admin", "Admin — مدیر")],
        initial="user",
    )


class AddUserForm(PortalUserFields, AdminUserCreationForm):
    initial_credit = money_field(
        "اعتبار اولیه (تومان، خالی برای پیش‌فرض)", required=False
    )
    credit_reason = forms.CharField(
        label="دلیل تخصیص اعتبار", required=False, max_length=240
    )


class EditUserForm(PortalUserFields, UserChangeForm):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.initial["role"] = (
            "admin" if self.instance.is_staff and self.instance.is_superuser else "user"
        )


class BalanceFilter(admin.SimpleListFilter):
    title = "اعتبار آزاد"
    parameter_name = "credit_state"

    def lookups(self, request, model_admin):
        return [("empty", "تمام‌شده"), ("low", "کمتر یا برابر ده درصد")]

    def queryset(self, request, queryset):
        return by_balance(queryset, self.value())


class ModelAccessFilter(admin.SimpleListFilter):
    title = "دسترسی به مدل فعال"
    parameter_name = "accessible_model"

    def lookups(self, request, model_admin):
        return (
            LanguageModel.objects.filter(enabled=True)
            .order_by("name", "pk")
            .values_list("pk", "name")
        )

    def queryset(self, request, queryset):
        if self.value() is None:
            return queryset
        if self.value() not in {str(pk) for pk, _ in self.lookup_choices}:
            return queryset.none()
        return by_model_grant(queryset, self.value())


class BulkModelAccessForm(forms.Form):
    operation = forms.ChoiceField(
        label="عملیات",
        choices=[
            ("add", "افزودن مدل‌های انتخاب‌شده"),
            ("remove", "حذف مدل‌های انتخاب‌شده"),
            ("set", "جایگزینی کل فهرست"),
        ],
    )
    allowed_models = model_selection_field()


@admin.action(
    permissions=["change"], description="تغییر دسترسی مدل‌های کاربران انتخاب‌شده"
)
def manage_model_access(modeladmin, request, queryset):
    form = BulkModelAccessForm(
        request.POST if "confirm_access" in request.POST else None
    )
    if form.is_valid():
        models = list(form.cleaned_data["allowed_models"])
        operation = form.cleaned_data["operation"]
        with transaction.atomic():
            accounts = (
                Account.objects.select_related("user")
                .select_for_update(of=("self",))
                .filter(user__in=queryset)
                .order_by("pk")
            )
            change_grants(accounts, operation, models)
            for account in accounts:
                audit(request.user, account, "تغییر گروهی دسترسی مستقیم مدل")
        modeladmin.message_user(request, "دسترسی کاربران به‌روزرسانی شد.")
        return None
    return TemplateResponse(
        request,
        "admin/portal/manage_model_access.html",
        {
            **modeladmin.admin_site.each_context(request),
            "title": "تغییر دسترسی کاربران به مدل‌ها",
            "form": form,
            "ids": queryset.values_list("pk", flat=True),
            "selection": ACTION_CHECKBOX_NAME,
        },
    )


admin.site.unregister(User)


@admin.register(User)
class PortalUserAdmin(UserAdmin):
    add_form = AddUserForm
    form = EditUserForm
    add_fieldsets = (
        *UserAdmin.add_fieldsets,
        (
            "دسترسی و اعتبار",
            {
                "fields": (
                    "role",
                    "is_active",
                    "allowed_models",
                    "initial_credit",
                    "credit_reason",
                )
            },
        ),
    )
    fieldsets = (
        UserAdmin.fieldsets[0],
        UserAdmin.fieldsets[1],
        (
            "دسترسی و اعتبار",
            {
                "fields": (
                    "role",
                    "is_active",
                    "allowed_models",
                    "consumed_tokens",
                    "credit_details",
                    "credit_history",
                    "model_report",
                )
            },
        ),
        UserAdmin.fieldsets[3],
    )
    actions = (manage_credit, manage_model_access)
    readonly_fields = (
        "credit_details",
        "credit_history",
        "model_report",
        "consumed_tokens",
        "last_login",
        "date_joined",
    )
    list_display = (
        "username",
        "email",
        "role_label",
        "is_active",
        "credit_details",
        "model_access_label",
        "last_use",
    )
    list_filter = ("is_active", ModelAccessFilter, BalanceFilter)
    filter_horizontal = ()

    def get_queryset(self, request):
        return (
            super()
            .get_queryset(request)
            .select_related("account")
            .prefetch_related("account__allowed_models", "groups__portal_models")
            .annotate(
                last_usage=Max(
                    "credit_entries__created_at", filter=Q(credit_entries__kind="usage")
                )
            )
        )

    @admin.display(description="مدل‌های مجاز")
    def model_access_label(self, obj):
        if obj.is_superuser:
            return "همهٔ مدل‌های فعال"
        models = set(obj.account.allowed_models.all())
        for group in obj.groups.all():
            models.update(group.portal_models.all())
        return "، ".join(sorted(m.name for m in models if m.enabled)) or "بدون دسترسی"

    @admin.display(description="آخرین مصرف")
    def last_use(self, obj):
        return obj.last_usage

    @admin.display(description="اعتبار کل / مصرف / مانده / رزرو (تومان) · درصد مصرف")
    def credit_details(self, obj):
        data = billing.balance(obj.account)
        amounts = " / ".join(
            str(billing.toman(data[k]))
            for k in (
                "credit_limit_rial",
                "credit_used_rial",
                "credit_remaining_rial",
                "credit_reserved_rial",
            )
        )
        return f"{amounts} · {100 * obj.account.credit_used_rial // (obj.account.credit_limit_rial or 1)}٪"

    @admin.display(description="تاریخچهٔ اعتبار")
    def credit_history(self, obj):
        return format_html(
            '<a href="{}">تغییر اعتبار</a> · {}',
            reverse("admin:portal_user_credit", args=[obj.pk]),
            ledger_link(user_id=obj.pk),
        )

    def get_urls(self):
        return [
            path(
                "<int:pk>/credit/",
                self.admin_site.admin_view(self.credit_view),
                name="portal_user_credit",
            ),
            *super().get_urls(),
        ]

    def credit_view(self, request, pk):
        if not self.has_change_permission(request):
            raise PermissionDenied
        obj = get_object_or_404(User, pk=pk)
        response = manage_credit(self, request, User.objects.filter(pk=obj.pk))
        return response or redirect("admin:auth_user_change", obj.pk)

    @admin.display(description="گزارش تفکیکی مدل‌ها و بازه زمانی")
    def model_report(self, obj):
        return format_html(
            '<a href="/?billing=user-model-usage&amp;user={}">گزارش مصرف این کاربر</a>',
            obj.pk,
        )

    @admin.display(description="نقش")
    def role_label(self, obj):
        return "Admin" if obj.is_staff and obj.is_superuser else "User"

    @admin.display(description="توکن مصرف‌شده")
    def consumed_tokens(self, obj):
        return obj.account.tokens_used

    def save_model(self, request, obj, form, change):
        # The admin change form is atomic. Serialize edits with admission and settlement.
        if change:
            Account.objects.select_for_update().get(user_id=obj.pk)
        if not change or "role" in form.changed_data:
            obj.is_staff = obj.is_superuser = form.cleaned_data["role"] == "admin"
        if obj.pk == request.user.pk and not (
            obj.is_staff and obj.is_active and obj.is_superuser
        ):
            raise PermissionDenied
        if not change and form.cleaned_data.get("initial_credit") is not None:
            obj.initial_credit_grant = (
                billing.rial(form.cleaned_data["initial_credit"]),
                form.cleaned_data.get("credit_reason") or "تخصیص هنگام ایجاد کاربر",
                request.user,
            )
        super().save_model(request, obj, form, change)
        if not change or "allowed_models" in form.changed_data:
            obj.account.allowed_models.set(form.cleaned_data["allowed_models"])
        if change and not obj.is_active and "is_active" in form.changed_data:
            cancel_turns(obj)

    def has_delete_permission(self, request, obj=None):
        return (
            obj is None or obj.pk != request.user.pk
        ) and super().has_delete_permission(request, obj)

    def delete_queryset(self, request, queryset):
        if queryset.filter(pk=request.user.pk).exists():
            raise PermissionDenied
        super().delete_queryset(request, queryset)


@admin.register(Account)
class AccountAdmin(admin.ModelAdmin):
    fields = ["user", "tokens_used"]
    list_display = ["user", "tokens_used"]
    search_fields = ["user__username"]
    readonly_fields = ["user", "tokens_used"]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def has_change_permission(self, request, obj=None):
        return False


class CatalogAdmin(admin.ModelAdmin):
    def save_model(self, request, obj, form, change):
        # Do not write a stale catalog snapshot back when an operator edits another field.
        if change:
            fields = [f.name for f in obj._meta.fields if f.name in form.changed_data]
            for side in pricing.SIDES:
                if side + "_toman" in form.changed_data:
                    fields.append(side + "_price_per_million_rial")
            if isinstance(obj, LanguageModel) and set(fields).intersection(
                pricing.TARIFF_FIELDS
            ):
                fields.extend(pricing.TARIFF_FIELDS)
            if getattr(form, "override_changed", False):
                fields.append("reasoning_overrides")
            if (
                isinstance(obj, LanguageModel)
                and obj.legacy_alias
                and {"connection", "model_id"}.intersection(fields)
            ):
                obj.legacy_alias = False
                fields.append("legacy_alias")
            if isinstance(obj, LanguageModel) and (
                set(fields).intersection(
                    {
                        "capability_overrides",
                        "reasoning_overrides",
                        "auto_thinking",
                        "canonical_model",
                        "canonical_provider",
                        "provider_output_limit",
                    }
                )
                or any(f.startswith("thinking_") for f in fields)
            ):
                obj.capability_reviewed_at = timezone.now()
                fields.append("capability_reviewed_at")
            obj.save(update_fields=fields)
        else:
            if isinstance(obj, LanguageModel):
                obj.capability_reviewed_at = timezone.now()
            super().save_model(request, obj, form, change)


@admin.register(LanguageModel)
class LanguageModelAdmin(CatalogAdmin):
    def get_urls(self):
        return [
            path(
                "<int:pk>/reset-capabilities/",
                self.admin_site.admin_view(self.reset_capabilities),
                name="portal_reset_capabilities",
            ),
            path(
                "<int:pk>/verify-reasoning/",
                self.admin_site.admin_view(self.probe),
                name="portal_model_probe",
            ),
            *super().get_urls(),
        ]

    def reset_capabilities(self, request, pk):
        return reset_view(self, request, pk)

    def probe(self, request, pk):
        return probe_view(self, request, pk)

    form = PriceForm
    list_display = [
        "name",
        "provider",
        "connection",
        "model_id",
        "enabled",
        "default_for_new_accounts",
        "prices",
        "model_stats",
    ]
    list_editable = ("default_for_new_accounts",)
    list_filter = ["provider", "connection", "enabled", "auto_thinking"]
    search_fields = ["name", "model_id"]
    autocomplete_fields = ["connection"]
    readonly_fields = [
        "effective_capabilities",
        "discovery_data",
        "profile_summary",
        "identity_summary",
        "probe_data",
    ]

    def get_queryset(self, request):
        return (
            super()
            .get_queryset(request)
            .select_related("connection")
            .annotate(
                n_users=Count(
                    "credittransaction__user",
                    distinct=True,
                    filter=Q(credittransaction__kind="usage"),
                ),
                n_requests=Count(
                    "credittransaction", filter=Q(credittransaction__kind="usage")
                ),
                spend=Sum(
                    "credittransaction__amount_rial",
                    filter=Q(credittransaction__kind="usage"),
                ),
            )
        )

    @admin.display(description="ورودی / کش / خروجی (تومان برای یک میلیون)")
    def prices(self, obj):
        q = pricing.PriceBook().quote(obj)
        if q.status != "ok":
            return "تعرفه در دسترس نیست"
        cached = q.incoming if q.cached is None else q.cached
        return (
            f"{obj.pricing_currency} · {billing.toman(q.incoming)} / "
            f"{billing.toman(cached)} / {billing.toman(q.outgoing)}"
        )

    @admin.display(description="کاربران / درخواست / مصرف (تومان)")
    def model_stats(self, obj):
        return format_html(
            '<a href="/?billing=user-model-usage&amp;model={}">{} / {} / {}</a>',
            obj.pk,
            obj.n_users,
            obj.n_requests,
            billing.toman(-(obj.spend or 0)),
        )

    fieldsets = [
        (
            "تعرفه فروش",
            {
                "fields": [
                    "pricing_currency",
                    "input_toman",
                    "cached_input_toman",
                    "output_toman",
                    "input_price_per_million_usd",
                    "cached_input_price_per_million_usd",
                    "output_price_per_million_usd",
                    "markup_percent",
                ],
                "description": (
                    "تعرفهٔ کش اختیاری است. خالی یعنی نرخ ورودی و صفر یعنی کش رایگان. "
                    "درصد افزوده روی هزینه خام اعمال می‌شود و با حاشیه سود نسبت به فروش تفاوت دارد."
                ),
            },
        ),
        (
            None,
            {
                "fields": [
                    "name",
                    "provider",
                    "connection",
                    "model_id",
                    "public_alias",
                    "identity_summary",
                    "enabled",
                    "default_for_new_accounts",
                ]
            },
        ),
        (
            "تنظیم استدلال (Reasoning Configuration)",
            {
                "fields": [
                    "auto_thinking",
                    "profile_summary",
                    "reasoning_policy",
                    "pin",
                    "reasoning",
                    "wire",
                    "reasoning_mandatory",
                    "reasoning_toggle",
                    "default_enabled",
                    "efforts",
                    "custom_efforts",
                    "default_effort",
                    "effort_required",
                    "toggle_required",
                    "budget_required",
                    "budget_min",
                    "budget_max",
                    "budget_presets",
                    "default_budget",
                ]
            },
        ),
        (
            "بودجه و پروتکل گفتگو",
            {
                "fields": [
                    "context_window",
                    "max_output_tokens",
                    "provider_output_limit",
                    "adaptive_min_output",
                    "output_parameter",
                    "stream_usage_option",
                    "tokenizer_name",
                    "framing_tokens",
                ]
            },
        ),
        (
            "تنظیمات سازگاری قدیمی",
            {
                "classes": ["collapse"],
                "fields": [
                    "thinking_contract",
                    "thinking_levels",
                    "thinking_default",
                    "thinking_budgets",
                ],
            },
        ),
        (
            "جزئیات فنی کشف",
            {
                "classes": ["collapse"],
                "fields": [
                    "canonical_provider",
                    "canonical_model",
                    "probe_data",
                    "effective_capabilities",
                    "capability_overrides",
                    "discovery_data",
                ],
            },
        ),
    ]

    @admin.display(description="مرجع مدل و اطمینان تطبیق")
    def identity_summary(self, obj):
        identity = current_catalog(obj).get("identity", {})
        status = identity.get("status", "unknown")
        if status == "ambiguous":
            return "چند تطبیق ممکن: " + "، ".join(
                "/".join(pair) for pair in identity["candidates"]
            )
        labels = {
            "manual": "تأیید مدیر",
            "exact": "شناسهٔ دقیق",
            "qualified_leaf": "شناسهٔ انتهای مسیر",
            "normalized": "تطبیق نرمال‌شده",
        }
        if status not in labels:
            return "نامعلوم"
        return f"{identity['provider']}/{identity['model']} · {labels[status]}"

    @admin.display(description="پروفایل مؤثر، منبع و تعارض‌ها")
    def profile_summary(self, obj):
        if not obj or not obj.pk:
            return "پس از ثبت مدل یا همگام‌سازی، پروفایل اینجا نمایش داده می‌شود."
        profile = runtime_model(obj).reasoning_profile.public()
        rows = []
        for key, item in reasoning_evidence(obj, TITLES).items():
            competing = " · ".join(
                f"{name}: {value}" for name, value in item["conflicts"].items()
            )
            rows.append(
                (
                    TITLES[key],
                    item["value"],
                    item["source"],
                    item["verification"],
                    competing or "—",
                )
            )
        table = format_html_join(
            "", "<tr><th>{}</th><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>", rows
        )
        return format_html(
            "<p>{} · {}</p><table><tr><th>قابلیت</th><th>مقدار</th><th>منبع</th><th>وضعیت تأیید</th><th>دادهٔ متفاوت کاتالوگ</th></tr>{}</table>",
            profile["mode"],
            ", ".join(c["type"] for c in profile["controls"]),
            table,
        )

    @admin.display(description="قابلیت مؤثر و منبع اطلاعات")
    def effective_capabilities(self, obj):
        if not obj:
            return "—"
        rows = format_html_join(
            "",
            "<tr><th>{}</th><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>",
            capability_details(obj),
        )
        return format_html(
            "<table><tr><th>قابلیت</th><th>مقدار</th><th>منبع</th><th>وضعیت شواهد</th><th>آخرین بررسی درگاه</th></tr>{}</table>",
            rows,
        )


class ConnectionForm(forms.ModelForm):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.fields["discovery_type"].required = False
        self.fields["auth_method"].required = False

    def clean_auth_method(self):
        return self.cleaned_data["auth_method"] or self.instance.auth_method or "auto"

    def clean_discovery_type(self):
        return self.cleaned_data["discovery_type"] or "compatible"


@admin.register(ModelConnection)
class ModelConnectionAdmin(CatalogAdmin):
    form = ConnectionForm
    list_display = [
        "name",
        "base_url",
        "discovery_type",
        "enabled",
        "last_synced_at",
        "sync_status",
    ]
    list_filter = ["enabled", "discovery_type"]
    search_fields = ["name"]
    readonly_fields = [
        "auth_detection",
        "sync_started_at",
        "last_synced_at",
        "sync_status",
        "sync_result",
    ]

    @admin.display(description="وضعیت همگام‌سازی")
    def sync_status(self, obj):
        result = obj.sync_result
        return ERRORS.get(result.get("code")) or {
            "ok": "کامل",
            "partial": "بخشی از ردیف‌ها نامعتبر بود",
            "running": "در حال اجرا",
        }.get(result.get("status"), "هنوز اجرا نشده")

    def get_urls(self):
        return [
            path(
                "<int:pk>/sync-models/",
                self.admin_site.admin_view(self.sync_view),
                name="portal_connection_sync",
            ),
            *super().get_urls(),
        ]

    def sync_view(self, request, pk):
        if request.method != "POST":
            return HttpResponseNotAllowed(["POST"])
        obj = get_object_or_404(ModelConnection, pk=pk)
        if not self.has_change_permission(
            request, obj
        ) or not self.admin_site.has_permission(request):
            raise PermissionDenied
        try:
            result = sync_models(pk)
            self.message_user(
                request,
                "افزوده: {added}، به‌روزشده: {updated}، بدون تغییر: {unchanged}، ردیف خطادار: {errors}، غایب: {absent}".format(
                    **result
                ),
                messages.WARNING if result["errors"] else messages.SUCCESS,
            )
            if result["registry"] in ("stale", "unavailable"):
                self.message_user(
                    request,
                    "Registry در دسترس نبود. نتیجهٔ استفاده از حافظهٔ محلی در گزارش ثبت شد.",
                    messages.WARNING,
                )
        except DiscoveryError as exc:
            self.message_user(request, str(exc), messages.ERROR)
        return redirect("admin:portal_modelconnection_change", pk)


@admin.register(SystemSettings)
class SystemSettingsAdmin(admin.ModelAdmin):
    fields = ["enable_model_comparison"]
    list_display = ["__str__", "enable_model_comparison"]

    def has_add_permission(self, request):
        return (
            super().has_add_permission(request) and not SystemSettings.objects.exists()
        )

    def has_delete_permission(self, request, obj=None):
        return False


from .models import GatewaySettings  # noqa: E402


@admin.register(GatewaySettings)
class GatewaySettingsAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return request.user.is_superuser and not GatewaySettings.objects.exists()

    def has_change_permission(self, request, obj=None):
        return request.user.is_superuser

    def has_delete_permission(self, request, obj=None):
        return False
