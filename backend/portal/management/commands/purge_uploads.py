import re
from itertools import batched

from django.core.management.base import BaseCommand
from django.db import transaction

from portal.images import cutoff
from portal.models import ChatImage


def orphaned_files(storage, directory="chat-images", depth=0):
    # Restrict recovery to application-generated keys in our own namespace.
    try:
        children, files = storage.listdir(directory)
    except FileNotFoundError:
        return
    if depth < 3:
        for child in children:
            if re.fullmatch(r"[0-9]{2,4}", child):
                yield from orphaned_files(storage, directory + "/" + child, depth + 1)
        return
    for group in batched(
        (
            directory + "/" + name
            for name in files
            if re.fullmatch("[0-9a-f]{32}", name)
        ),
        500,
    ):
        live = set(
            ChatImage.objects.filter(file__in=group).values_list("file", flat=True)
        )
        for key in set(group) - live:
            try:
                if (
                    storage.get_modified_time(key) < cutoff()
                    and not ChatImage.objects.filter(file=key).exists()
                ):
                    yield key
            except FileNotFoundError:
                continue


class Command(BaseCommand):
    help = "Expire abandoned private uploads without touching committed conversations."

    def add_arguments(self, parser):
        parser.add_argument(
            "--sweep",
            action="store_true",
            help="Also recover old files from interrupted writes or failed deletes.",
        )

    def handle(self, *args, **options):
        expired = ChatImage.objects.filter(conversation=None, created_at__lt=cutoff())
        count = 0
        while True:
            with transaction.atomic():
                # Binding a message locks the same rows.
                ids = list(
                    expired.select_for_update().values_list("pk", flat=True)[:100]
                )
                if not ids:
                    break
                expired.filter(pk__in=ids).delete()
                count += len(ids)
        self.stdout.write(f"Deleted {count} expired uploads.")
        if options["sweep"]:
            storage = ChatImage._meta.get_field("file").storage
            for key in orphaned_files(storage):
                storage.delete(key)
