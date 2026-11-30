from django import forms
from django.core import signing
from django.core.exceptions import PermissionDenied, ValidationError
from django.http import HttpResponseNotAllowed
from django.shortcuts import get_object_or_404, redirect
from django.utils import timezone
from django.template.response import TemplateResponse

from .capabilities import resolve
from .discovery_http import DiscoveryError
from .models import LanguageModel
from .probing import PATHS, advance, plan_for


class ProbeForm(forms.Form):
    contracts = forms.MultipleChoiceField(
        label="قراردادهای آزمایش",
        choices=PATHS.items(),
        widget=forms.CheckboxSelectMultiple,
    )
    efforts = forms.CharField(
        label="سطح‌های پیشنهادی برای آزمایش، جداشده با ویرگول", max_length=160
    )
    cap = forms.IntegerField(
        label="حداکثر خروجی هر تماس", initial=64, min_value=1, max_value=256
    )
    budget = forms.IntegerField(
        label="سقف مجموع توکن خروجی آزمایش", initial=512, min_value=1, max_value=2304
    )


def probe_view(admin, request, pk):
    model = get_object_or_404(LanguageModel.objects.select_related("connection"), pk=pk)
    if not admin.has_change_permission(
        request, model
    ) or not admin.admin_site.has_permission(request):
        raise PermissionDenied
    if request.method not in ("GET", "POST"):
        return HttpResponseNotAllowed(["GET", "POST"])
    facts, _ = resolve(model)
    form = ProbeForm(
        request.POST
        if request.method == "POST" and "ticket" not in request.POST
        else None,
        initial={
            "contracts": [facts["wire"]] if facts.get("wire") in PATHS else [],
            "efforts": ", ".join(facts.get("efforts", [])[:3]),
        },
    )
    ctx = {
        **admin.admin_site.each_context(request),
        "opts": model._meta,
        "original": model,
        "form": form,
        "title": "بررسی استدلال و آزمایش سطح‌ها",
    }
    salt = f"capability-probe:{request.user.pk}:{model.pk}"
    try:
        if request.method == "POST" and "ticket" in request.POST:
            ticket = request.POST["ticket"]
            plan = signing.loads(ticket, salt=salt, max_age=900)
            index = int(request.POST.get("step", "-1"))
            data = advance(
                request.user, pk, plan, index, request.POST.get("consent") == "yes"
            )
            ctx.update(
                result=data["rows"],
                finished=data.get("finished"),
                plan=plan,
                step=len(data["rows"]),
                ticket=ticket,
            )
        elif form.is_bound and form.is_valid():
            fields = form.cleaned_data
            efforts = [
                v.strip() for v in fields["efforts"].replace("،", ",").split(",")
            ]
            plan = plan_for(
                model, fields["contracts"], efforts, fields["cap"], fields["budget"]
            )
            ctx.update(plan=plan, ticket=signing.dumps(plan, salt=salt), step=0)
    except (ValueError, signing.BadSignature):
        ctx["error"] = "پیش‌نمایش معتبر نیست. طرح تازه بسازید."
    except (ValidationError, DiscoveryError) as exc:
        ctx["error"] = (
            " ".join(exc.messages) if isinstance(exc, ValidationError) else str(exc)
        )
    return TemplateResponse(request, "admin/portal/probe.html", ctx)


def reset_view(admin, request, pk):
    model = get_object_or_404(LanguageModel, pk=pk)
    if not admin.has_change_permission(
        request, model
    ) or not admin.admin_site.has_permission(request):
        raise PermissionDenied
    if request.method == "POST" and request.POST.get("confirm") == "yes":
        LanguageModel.objects.filter(pk=pk).update(
            canonical_provider="",
            canonical_model="",
            reasoning_overrides={},
            capability_overrides={},
            auto_thinking=True,
            capability_reviewed_at=timezone.now(),
        )
        admin.message_user(
            request,
            "شناسایی خودکار فعال شد. برای بازخوانی مرجع مدل، اتصال را همگام کنید.",
        )
        return redirect("admin:portal_languagemodel_change", pk)
    if request.method != "GET":
        return HttpResponseNotAllowed(["GET", "POST"])
    return TemplateResponse(
        request,
        "admin/portal/reset_capabilities.html",
        {
            **admin.admin_site.each_context(request),
            "original": model,
            "title": "بازگشت به شناسایی خودکار",
        },
    )
