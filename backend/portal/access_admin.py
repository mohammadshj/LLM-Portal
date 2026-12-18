"""Django groups, permissions and direct model grants, with the same account locks as chat."""

from django.contrib.auth.models import Group, Permission, User
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, F, Q, OuterRef, Subquery
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from django.views.decorators.debug import sensitive_variables
from rest_framework import serializers

from . import billing
from .admin_common import ManagementView, Confirmed, checked, audit, page, selected, ids
from .billing_reports import number_param
from .models import Account, LanguageModel, Message, CreditTransaction
from .permissions import is_portal_admin


class UserFields(Confirmed):
    username = serializers.CharField(
        max_length=150, validators=[UnicodeUsernameValidator()]
    )
    first_name = serializers.CharField(max_length=150, allow_blank=True, required=False)
    last_name = serializers.CharField(max_length=150, allow_blank=True, required=False)
    email = serializers.EmailField(max_length=254, allow_blank=True, required=False)
    is_active = serializers.BooleanField()
    role = serializers.ChoiceField(choices=["user", "staff", "admin"])
    password = serializers.CharField(
        write_only=True, trim_whitespace=False, max_length=1024, required=False
    )
    groups = ids(required=False)
    permissions = ids(required=False)
    models = ids(required=False)
    initial_credit = serializers.DecimalField(
        max_digits=16, decimal_places=1, min_value=0, required=False
    )
    reason = serializers.CharField(max_length=240, required=False)


class GroupFields(Confirmed):
    name = serializers.CharField(max_length=150)
    permissions = ids()
    models = ids()


class Batch(Confirmed):
    users = serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=2**31 - 1),
        allow_empty=False,
        max_length=100,
    )


class Grants(Batch):
    models = ids()
    operation = serializers.ChoiceField(choices=["set", "add", "remove"])


class Funds(Batch):
    amount = serializers.DecimalField(max_digits=16, decimal_places=1, min_value=0)
    operation = serializers.ChoiceField(choices=["grant", "decrease", "set", "refund"])
    reference = serializers.UUIDField()
    reason = serializers.CharField(max_length=240)
    refund_of = serializers.IntegerField(
        min_value=1, max_value=2**63 - 1, required=False
    )


def change_grants(accounts, operation, models):
    for account in accounts:
        if operation == "set":
            account.allowed_models.set(models)
        elif operation == "add":
            account.allowed_models.add(*models)
        elif operation == "remove":
            account.allowed_models.remove(*models)
        else:
            raise ValidationError("عملیات دسترسی نامعتبر است.")


def cancel_turns(user):
    Message.objects.filter(
        conversation__user=user, role="user", status="running"
    ).update(cancel_requested=True)


def role(u):
    return (
        "admin" if u.is_staff and u.is_superuser else "staff" if u.is_staff else "user"
    )


def summary(user):
    return dict(
        id=user.pk,
        username=user.username,
        email=user.email,
        first_name=user.first_name,
        last_name=user.last_name,
        role=role(user),
        is_active=user.is_active,
        last_login=user.last_login,
        last_usage=user.last_usage,
        date_joined=user.date_joined,
        tokens_used=user.account.tokens_used,
        **billing.balance(user.account),
    )


def keys(qs):
    return list(qs.order_by("pk").values_list("pk", flat=True))


def editable(actor, users):
    # Re-check the operator after taking locks, even if a concurrent request demoted them.
    locked = {
        u.pk: u for u in selected(User.objects.select_for_update(), [actor.pk, *users])
    }
    if not is_portal_admin(locked[actor.pk]):
        raise ValidationError("دسترسی مدیر تغییر کرده است.")
    return locked


def by_model_grant(rows, model):
    return rows.filter(
        Q(is_superuser=True)
        | Q(pk__in=Account.objects.filter(allowed_models=model).values("user_id"))
        | Q(
            pk__in=User.groups.through.objects.filter(
                group__portal_models=model
            ).values("user_id")
        )
    )


def by_balance(rows, status):
    if status not in ("empty", "low"):
        return rows
    rows = rows.annotate(
        available=F("account__credit_limit_rial")
        - F("account__credit_used_rial")
        - F("account__credit_reserved_rial")
    )
    if status == "empty":
        return rows.filter(available=0)
    return rows.filter(
        available__gt=0, available__lte=F("account__credit_limit_rial") / 10
    )


class Users(ManagementView):
    def read(self, actor, params, pk=None):
        rows = User.objects.select_related("account").annotate(
            last_usage=Subquery(
                CreditTransaction.objects.filter(user_id=OuterRef("pk"), kind="usage")
                .order_by("-created_at")
                .values("created_at")[:1]
            )
        )
        if pk:
            u = get_object_or_404(rows, pk=pk)
            return {
                **summary(u),
                "self": u.pk == actor.pk,
                "groups": keys(u.groups),
                "models": keys(u.account.allowed_models),
                "permissions": keys(u.user_permissions),
                "group_models": keys(
                    LanguageModel.objects.filter(allowed_groups__user=u).distinct()
                ),
                "effective": keys(
                    Permission.objects.all()
                    if u.is_superuser
                    else Permission.objects.filter(
                        Q(user=u) | Q(group__user=u)
                    ).distinct()
                )
                if u.is_active
                else [],
            }
        if q := params.get("q", "").strip()[:150]:
            rows = rows.filter(
                Q(username__icontains=q)
                | Q(email__icontains=q)
                | Q(first_name__icontains=q)
                | Q(last_name__icontains=q)
            )
        if group := number_param(params, "group"):
            rows = rows.filter(groups=group)
        if model := number_param(params, "model"):
            rows = by_model_grant(rows, model)
        status = params.get("status")
        if status in ("active", "inactive"):
            rows = rows.filter(is_active=status == "active")
        rows = by_balance(rows, status)
        if params.get("role") in ("user", "staff", "admin"):
            rows = rows.filter(
                is_staff=params["role"] != "user",
                is_superuser=params["role"] == "admin",
            )
        order = {
            "name": "username",
            "login": F("last_login").desc(nulls_last=True),
            "balance": "-account__credit_limit_rial",
            "usage": "-account__credit_used_rial",
        }.get(params.get("sort"), "-date_joined")
        return page(rows.order_by(order, "pk"), params, summary)

    @sensitive_variables()
    @transaction.atomic
    def write(self, actor, body, pk=None):
        locked = editable(actor, [pk] if pk else [])
        u = locked[pk] if pk else User()
        if pk:
            account = billing.locked_account(pk)
        if body.get("action") == "delete":
            if not pk or pk == actor.pk or body.get("username") != u.username:
                raise ValidationError("حذف حساب فعلی یا نام ناهماهنگ مجاز نیست.")
            if (
                CreditTransaction.objects.filter(Q(user=u) | Q(created_by=u)).exists()
                or u.logentry_set.exists()
                or u.conversation_set.exists()
                or account.credit_reserved_rial
                or account.tokens_used
            ):
                raise ValidationError(
                    "این حساب سابقه دارد. به جای حذف آن را غیرفعال کنید."
                )
            audit(actor, u, "حذف حساب بدون سابقه", deleted=True)
            u.delete()
            return {"deleted": True}
        data = checked(UserFields, body)
        if pk == actor.pk and (
            not data["is_active"]
            or data["role"] != "admin"
            or data["username"] != u.username
            or "password" in data
        ):
            raise ValidationError(
                "تغییر نقش، نام ورود، رمز یا غیرفعال کردن حساب جاری در این فرم مجاز نیست."
            )
        if pk and "initial_credit" in data:
            raise ValidationError("اعتبار حساب موجود را از بخش مالی تغییر دهید.")
        was_active = u.is_active
        prior_role = role(u)
        for key in ("first_name", "last_name", "username", "email", "is_active"):
            if key in data:
                setattr(u, key, data[key])
        u.is_staff = data["role"] != "user"
        u.is_superuser = data["role"] == "admin"
        if "password" in data:
            validate_password(data["password"], u)
            u.set_password(data["password"])
        elif not pk:
            u.set_unusable_password()
        if "initial_credit" in data:
            u.initial_credit_grant = (
                billing.rial(data["initial_credit"]),
                data.get("reason", "اعتبار اولیهٔ کاربر"),
                actor,
            )
        u.full_clean()
        u.save()
        if pk and was_active and not u.is_active:
            cancel_turns(u)
        if "permissions" in data:
            u.user_permissions.set(selected(Permission.objects, data["permissions"]))
        if "groups" in data:
            u.groups.set(selected(Group.objects, data["groups"]))
        if "models" in data:
            u.account.allowed_models.set(
                selected(LanguageModel.objects, data["models"])
            )
        changes = ["ویرایش حساب" if pk else "ایجاد حساب"]
        if prior_role != role(u):
            changes.append("تغییر نقش")
        if was_active != u.is_active:
            changes.append("تغییر وضعیت")
        if "password" in data:
            changes.append("تنظیم رمز عبور")
        if data.keys() & {"permissions", "models", "groups"}:
            changes.append("تنظیم دسترسی")
        audit(actor, u, "، ".join(changes), not pk)
        return {"id": u.pk}


def group_count(through):
    # Independent counts avoid multiplying members by permissions by models.
    counts = (
        through.objects.filter(group_id=OuterRef("pk"))
        .values("group_id")
        .annotate(n=Count("pk"))
        .values("n")
    )
    return Coalesce(Subquery(counts), 0)


class Groups(ManagementView):
    def read(self, actor, params, pk=None):
        if pk:
            g = get_object_or_404(Group, pk=pk)
            return {
                "id": g.pk,
                "name": g.name,
                "permissions": keys(g.permissions),
                "models": keys(g.portal_models),
            }
        rows = (
            Group.objects.filter(name__icontains=params.get("q", "")[:150])
            .order_by("name")
            .annotate(
                members=group_count(User.groups.through),
                permissions_count=group_count(Group.permissions.through),
                models_count=group_count(LanguageModel.allowed_groups.through),
            )
        )
        return page(
            rows.values("id", "name", "members", "permissions_count", "models_count"),
            params,
        )

    @transaction.atomic
    def write(self, actor, body, pk=None):
        group = (
            get_object_or_404(Group.objects.select_for_update(), pk=pk)
            if pk
            else Group()
        )
        if body.get("action") == "delete":
            if not pk or body.get("name") != group.name:
                raise ValidationError("نام گروه تغییر کرده است.")
            audit(actor, group, "حذف گروه", deleted=True)
            group.delete()
            return {"deleted": True}
        data = checked(GroupFields, body)
        group.name = data["name"]
        group.full_clean()
        group.save()
        group.permissions.set(selected(Permission.objects, data["permissions"]))
        group.portal_models.set(selected(LanguageModel.objects, data["models"]))
        audit(actor, group, "تنظیم گروه، مجوزها و مدل‌ها", not pk)
        return {"id": group.pk}


class Options(ManagementView):
    def read(self, actor, params, kind):
        q = params.get("q", "")[:150]
        if kind == "models":
            rows = LanguageModel.objects.filter(
                Q(name__icontains=q)
                | Q(model_id__icontains=q)
                | Q(connection__name__icontains=q)
            ).order_by("name", "pk")
            return page(
                rows.values(
                    "id",
                    "name",
                    "model_id",
                    "connection__name",
                    "default_for_new_accounts",
                ),
                params,
            )
        if kind == "groups":
            return page(
                Group.objects.filter(name__icontains=q)
                .order_by("name")
                .values("id", "name"),
                params,
            )
        rows = Permission.objects.filter(
            Q(codename__icontains=q)
            | Q(name__icontains=q)
            | Q(content_type__app_label__icontains=q)
        )
        return page(
            rows.values("id", "name", "codename", "content_type__app_label"), params
        )


class BatchAction(ManagementView):
    @transaction.atomic
    def write(self, actor, body, kind):
        data = checked(Funds if kind == "credit" else Grants, body)
        keys = data["users"]
        editable(actor, keys)
        accounts = list(
            Account.objects.select_related("user")
            .select_for_update(of=("self",))
            .filter(user_id__in=keys)
            .order_by("pk")
        )
        if len(accounts) != len(set(keys)):
            raise ValidationError("حساب پیدا نشد.")
        if kind == "credit":
            if data["operation"] == "refund" and (
                len(accounts) != 1 or not data.get("refund_of")
            ):
                raise ValidationError("یک کاربر و شناسهٔ تراکنش مصرف لازم است.")
            for account in accounts:
                row = billing.change_credit(
                    account.user_id,
                    data["operation"],
                    billing.rial(data["amount"]),
                    str(data["reference"]),
                    data["reason"],
                    actor,
                    data.get("refund_of"),
                )
                if row.created_by_id != actor.pk:
                    raise ValidationError("مرجع عملیات تکراری است.")
        else:
            models = selected(LanguageModel.objects, data["models"])
            change_grants(accounts, data["operation"], models)
            for account in accounts:
                audit(actor, account, "تغییر گروهی دسترسی مستقیم مدل")
        return {"count": len(accounts)}
