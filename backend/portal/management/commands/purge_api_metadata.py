from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone

from portal.models import APIRequest, GatewaySettings


class Command(BaseCommand):
    help = "Expire non-financial gateway metadata. Preserve every ledger reference."

    def handle(self, *args, **options):
        cutoff = timezone.now() - timedelta(days=GatewaySettings.current().retention_days)
        stale = APIRequest.objects.filter(
            finished_at__lt=cutoff, billing_status="none", credittransaction=None
        )
        count = 0
        while ids := list(stale.values_list("pk", flat=True)[:1000]):
            count += stale.filter(pk__in=ids).delete()[0]
        self.stdout.write(f"Expired {count} gateway records.")
