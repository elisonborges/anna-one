# Inventory authorization
POST /v1/inventory/authorize. Reuses existing inventario module; explicit individual entitlement and active institution membership required. Initially institution_admin only, organization-wide. No Master bypass; no automatic permission grants. Other profiles remain denied until granular scope enforcement. Worker deployment and live authorization tests pending.
