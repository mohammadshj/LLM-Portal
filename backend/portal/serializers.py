from rest_framework import serializers

from .pricing import PriceBook
from .images import accepts_images, metadata
from .capabilities import runtime_model
from .model_catalog import chat_ready, describe_model
from .models import Conversation, LanguageModel, Message


class ModelSerializer(serializers.ModelSerializer):
    reasoning_profile = serializers.SerializerMethodField()

    def get_reasoning_profile(self, model):
        return model.reasoning_profile.public()

    reasoning_supported = serializers.BooleanField(read_only=True, allow_null=True)

    def to_representation(self, instance):
        model = (
            instance if hasattr(instance, "catalog_facts") else runtime_model(instance)
        )
        if not hasattr(self, "prices"):
            self.prices = PriceBook()
        quote = self.prices.apply(model)
        data = super().to_representation(model)
        if model.pricing_currency == "USD":
            data.update(
                pricing_currency=model.pricing_currency,
                pricing_available=quote.status == "ok",
                pricing_status=quote.status,
                exchange_rate_updated_at=quote.rate.source_timestamp
                if quote.rate
                else None,
            )
        if (
            self.context.get("request")
            and self.context["request"].query_params.get("catalog") == "1"
        ):
            data["reasoning_sources"] = model.reasoning_sources
            data.update(describe_model(instance, model))
            data["accepts_images"] = accepts_images(model)
            if (
                model.pricing_currency == "USD"
                and model.enabled
                and chat_ready(model)
                and quote.status in ("rate_unavailable", "overflow")
            ):
                data["pricing_blocked"] = True
        return data

    class Meta:
        model = LanguageModel
        fields = [
            "id",
            "name",
            "provider",
            "input_price_per_million_rial",
            "output_price_per_million_rial",
            "context_window",
            "max_output_tokens",
            "thinking_levels",
            "thinking_default",
            "reasoning_supported",
            "reasoning_profile",
        ]


class MessageSerializer(serializers.ModelSerializer):
    images = serializers.SerializerMethodField()

    def get_images(self, obj):
        return (
            [metadata(link.image) for link in obj.image_links.all()]
            if obj.role == "user"
            else []
        )

    free_tariff = serializers.SerializerMethodField()

    def get_free_tariff(self, obj):
        return obj.input_price_snapshot_rial == obj.output_price_snapshot_rial == 0

    elapsed_ms = serializers.IntegerField(read_only=True, allow_null=True)

    model_name = serializers.CharField(
        source="model.name", default=None, read_only=True
    )

    class Meta:
        model = Message
        fields = [
            "id",
            "role",
            "content",
            "images",
            "model_name",
            "model_id",
            "parent_id",
            "status",
            "request_id",
            "error",
            "usage_source",
            "elapsed_ms",
            "cost_rial",
            "free_tariff",
            "feedback",
            "cached_input_tokens",
            "limited_output_tokens",
            "input_price_snapshot_rial",
            "output_price_snapshot_rial",
            "billing_status",
            "billing_source",
            "thinking_level",
            "reasoning_settings",
            "reasoning_content",
            "reasoning_tokens",
            "total_tokens",
            "input_tokens",
            "output_tokens",
            "created_at",
        ]


class ConversationSerializer(serializers.ModelSerializer):
    is_processing = serializers.BooleanField(read_only=True)

    class Meta:
        model = Conversation
        fields = ["id", "title", "created_at", "is_processing", "pinned"]


class BranchSelectionSerializer(serializers.Serializer):
    version_id = serializers.IntegerField(min_value=1)
    expected_leaf = serializers.IntegerField(
        min_value=1, allow_null=True, required=False
    )


class ImageTargets(serializers.Serializer):
    model_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), min_length=1, max_length=3
    )


class SendSerializer(serializers.Serializer):
    image_ids = serializers.ListField(
        child=serializers.UUIDField(), max_length=12, required=False
    )
    edit_of = serializers.IntegerField(min_value=1, required=False)
    expected_leaf = serializers.IntegerField(
        min_value=1, allow_null=True, required=False
    )
    reasoning = serializers.DictField(child=serializers.DictField(), required=False)
    thinking = serializers.DictField(
        child=serializers.RegexField(
            r"\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}\Z", max_length=32
        ),
        required=False,
    )
    request_id = serializers.UUIDField(required=False)
    content = serializers.CharField(
        max_length=12000, trim_whitespace=True, allow_blank=True, default=""
    )
    model_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        min_length=1,
        max_length=3,
        required=False,
    )

    def validate_model_ids(self, value):
        if len(set(value)) != len(value):
            raise serializers.ValidationError("مدل تکراری مجاز نیست.")
        return value
