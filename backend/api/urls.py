from django.urls import path, re_path

from . import views

urlpatterns = [
    path("meta", views.meta),
    path("zones", views.zones),
    path("alerts", views.alerts),
    path("alerts/<str:alert_id>", views.alert_detail),
    path("export/alerts.geojson", views.export_alerts),
    path("point", views.point),
    path("analyze", views.analyze),
    path("stats", views.stats),
    re_path(r"^tiles/(?P<layer>\w+)/(?P<key>[\w-]+)/(?P<z>\d+)/(?P<x>\d+)/(?P<y>\d+)\.png$", views.tile),
]
