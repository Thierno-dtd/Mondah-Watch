"""Database models. Geometries are stored as GeoJSON (no GeoDjango / PostGIS)."""
from django.db import models


class Acquisition(models.Model):
    date = models.DateField(unique=True)
    granule_id = models.CharField(max_length=128, unique=True)
    status = models.CharField(max_length=16)  # provisional | validated (from the product DOI)
    product_doi = models.CharField(max_length=64)
    product_version = models.CharField(max_length=16)
    composite_release = models.CharField(max_length=16)
    track = models.IntegerField()
    frame = models.IntegerField()
    pass_direction = models.CharField(max_length=16)
    start_time = models.CharField(max_length=40)

    class Meta:
        ordering = ["date"]


class Zone(models.Model):
    slug = models.SlugField(unique=True)
    name = models.CharField(max_length=128)
    source = models.CharField(max_length=256)
    derived = models.BooleanField(default=False)
    geometry = models.JSONField()
    area_km2 = models.FloatField()


class Alert(models.Model):
    TYPES = [("canopy_loss", "Canopy loss"), ("new_built_surface", "New built surface"), ("other", "Other")]
    STATUS = [("candidate", "Candidate"), ("confirmed", "Confirmed"), ("rejected", "Rejected"),
              ("uncertain", "Uncertain")]

    alert_id = models.CharField(max_length=16, unique=True)
    geometry = models.JSONField()
    lon = models.FloatField()
    lat = models.FloatField()
    area_ha = models.FloatField()
    n_pixels = models.IntegerField()
    hv_drop_db = models.FloatField()
    hv_drop_first_db = models.FloatField()
    hh_change_db = models.FloatField()
    type = models.CharField(max_length=24, choices=TYPES)
    confidence = models.FloatField()
    confidence_parts = models.JSONField()
    tide_sensitive = models.BooleanField()
    mangrove_share = models.FloatField()
    landcover_before = models.CharField(max_length=32)
    period = models.JSONField()
    status = models.CharField(max_length=16, choices=STATUS, default="candidate")
    zones = models.ManyToManyField(Zone, related_name="alerts", blank=True)

    class Meta:
        ordering = ["-confidence"]


class Validation(models.Model):
    VERDICTS = [("confirmed", "Confirmed"), ("rejected", "Rejected"), ("uncertain", "Uncertain")]
    alert = models.ForeignKey(Alert, on_delete=models.CASCADE, related_name="validations")
    verdict = models.CharField(max_length=16, choices=VERDICTS)
    note = models.TextField(blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created"]
