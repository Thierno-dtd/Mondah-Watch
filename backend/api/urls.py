from django.urls import path, re_path

from . import views

urlpatterns = [
    path("meta", views.meta),
    path("zones", views.zones),
    path("alerts", views.alerts),
    path("alerts/<str:alert_id>", views.alert_detail),
    path("alerts/<str:alert_id>/optical", views.alert_optical),
    path("alerts/<str:alert_id>/validate", views.alert_validate),
    path("validation", views.validation_summary),
    path("classification", views.classification),
    path("pipeline", views.pipeline_status),
    path("scenario/meta", views.scenario_meta),
    path("scenario/stats", views.scenario_stats),
    path("scenario/grid", views.scenario_grid),
    path("scenario/image.png", views.scenario_image),
    path("chip.png", views.chip),
    path("buildings", views.buildings),
    path("forest3d", views.forest3d_scene),
    path("time3d", views.time3d_scene),
    path("whatif", views.whatif_run),
    path("whatif/forest3d", views.whatif_forest3d),
    path("pipeline/search", views.pipeline_search),
    path("pipeline/run", views.pipeline_run),
    path("export/alerts.geojson", views.export_alerts),
    path("point", views.point),
    path("analyze", views.analyze),
    path("stats", views.stats),
    re_path(r"^tiles/(?P<layer>\w+)/(?P<key>[\w-]+)/(?P<z>\d+)/(?P<x>\d+)/(?P<y>\d+)\.png$", views.tile),
]
