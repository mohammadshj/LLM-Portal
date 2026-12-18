from django.core.management.base import BaseCommand, CommandError
from django.core.exceptions import ValidationError
from django.db import transaction
from portal.credentials import seal, unseal
from portal.models import ModelConnection


class Command(BaseCommand):
    help = (
        "Re-encrypt all stored provider keys under the first LLM_CREDENTIAL_KEYS key."
    )

    @transaction.atomic
    def handle(self, **options):
        count = 0
        for conn in ModelConnection.objects.select_for_update().exclude(
            encrypted_key=""
        ):
            try:
                conn.encrypted_key = seal(conn, unseal(conn))
            except ValidationError:
                raise CommandError(f"تعویض کلید اتصال {conn.pk} ناموفق بود.") from None
            conn.save(update_fields=["encrypted_key"])
            count += 1
        self.stdout.write(str(count))
