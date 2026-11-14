"""Search ASF for NISAR GCOV passes on track 94 / frame 88 and print what is usable."""
import json

from django.core.management.base import BaseCommand
from django.utils import timezone

from science import pipeline as pl
from science.config import PROCESSED_DIR


class Command(BaseCommand):
    help = "Search new NISAR GCOV passes (asf_search)"

    def handle(self, *args, **opts):
        found = pl.search()
        (PROCESSED_DIR / "search.json").write_text(json.dumps({"at": timezone.now().isoformat(), "products": found}, indent=2))
        for p in found:
            flag = "local" if p["local"] else ("NEW" if p["usable"] else "-")
            self.stdout.write(f"{p['date']}  {p['stage']:<11} {p['polarization']}  {flag:<5}  {p['reason']}")
        self.stdout.write(f"credentials: {pl.credentials() or 'none (download disabled)'}")
