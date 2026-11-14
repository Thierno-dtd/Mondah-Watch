"""Run the whole chain synchronously (schedulable with cron or Windows Task Scheduler)."""
from django.core.management.base import BaseCommand, CommandError

from api import runner


class Command(BaseCommand):
    help = "search -> download -> ingest -> harmonise -> detect -> classify -> publish"

    def handle(self, *args, **opts):
        if runner.is_running():
            raise CommandError("A pipeline run is already in progress.")
        run = runner.execute(runner.create_run("cli"))
        for s in run.steps.all():
            self.stdout.write(f"{s.name:<10} {s.state:<8} {s.message}")
        if run.state == "failed":
            raise CommandError(run.error)
