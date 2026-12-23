BEGIN;
-- No browser Supabase sessions may read administrative telemetry or mutate registries.
-- service_role collector and scoped Edge API are preserved; sanitized public snapshot untouched.
REVOKE ALL ON public.health_monitor_checks, public.health_monitor_database_metrics,
 public.health_monitor_notifications, public.health_monitor_processing_metrics,
 public.health_monitor_resend_metrics, public.health_monitor_storage_metrics,
 public.health_monitor_preventive_events, public.health_monitor_preventive_outbox,
 public.health_client_monitors FROM PUBLIC,anon,authenticated;
COMMIT;
