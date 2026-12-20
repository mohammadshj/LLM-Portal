import signal
from threading import Event

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections

from portal import exchange_rate as fx


class Command(BaseCommand):
    help = "Refresh USD_IRR_FREE once or poll on the configured schedule."

    def add_arguments(self, parser):
        group = parser.add_mutually_exclusive_group()
        group.add_argument("--worker", action="store_true")
        group.add_argument(
            "--check-source",
            action="store_true",
            help="Validate the real feed without recording a rate.",
        )

    def handle(self, *args, **kwargs):
        if kwargs["check_source"]:
            if not settings.EXCHANGE_RATE_ENABLED:
                raise CommandError("Exchange rate updates disabled")
            try:
                rate = fx.download(fx.options(fx.read_state()))
            except ValidationError as exc:
                raise CommandError(exc.messages[0]) from None
            self.stdout.write(
                f"{rate.source_symbol} {rate.source_timestamp.isoformat()} OK"
            )
            return
        if not kwargs["worker"]:
            status = fx.refresh()
            if status == "failed":
                raise CommandError(fx.read_state().last_error)
            self.stdout.write(status)
            return
        stop = Event()
        for sig in (signal.SIGINT, signal.SIGTERM):
            signal.signal(sig, lambda *_: stop.set())
        while not stop.is_set():
            close_old_connections()
            try:
                status = fx.refresh(scheduled=True)
                if status not in ("waiting", "disabled"):
                    self.stdout.write(status)
            except Exception:
                self.stderr.write(
                    "Waiting for database, migrations or valid exchange settings."
                )
            finally:
                close_old_connections()
            stop.wait(15)
