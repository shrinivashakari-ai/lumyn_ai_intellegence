# Lumyn API capability map (Intelligence discovery)

Generated from live OpenAPI at http://127.0.0.1:8000/openapi.json. **232** paths.

Intelligence analytics reuse these domains where noted; chat does not call arbitrary endpoints.

## Activity Report (3)

- GET /activity_report — Get Activity Logs
- GET /activity_report/export/download — Download Activity Logs Csv
- POST /activity_report/export/send_by_email — Send Activity Logs Email

## Alert Workflows (8)

- GET /alert/action-center — Get Alert Action Center
- GET /alert/complaints/{reference} — Get Alert Complaint
- GET /alert/{alert_ref}/troubleshooting — Troubleshoot Alert
- PATCH /alert/complaints/{reference} — Update Alert Complaint
- POST /alert/{alert_ref}/acknowledge — Acknowledge Alert
- POST /alert/{alert_ref}/complaints — Create Alert Complaint
- POST /alert/{alert_ref}/escalate — Escalate Alert
- POST /alert/{alert_ref}/hide — Hide Alert Popup

## Alerts (6)

- GET /alert/active_alerts — Get Active Alerts
- GET /alert/active_alerts/download — Download Active Alerts Csv
- GET /alert/alerts_types — Get Alert Types
- POST /alert/active_alerts/send_by_email — Send Active Alerts Email
- POST /alert/discover_devices — Discover Devices
- POST /alert/reconcile_live — Reconcile Live Alerts

## Area (11)

- GET /area/coordinates/{area_id} — Get Coordinates By Area Id
- GET /area/full_area_status — Get Scene Zone Status Summary
- GET /area/shade_groups — Shade Groups
- GET /area/size_and_load — Size And Load All Floors
- POST /area/area_size_download — Download Area Csv
- POST /area/reference_length — Set Reference Length
- POST /area/rename — Rename Area
- POST /area/scene_activate — Activate Scene
- POST /area/scene_list — Get Area List
- POST /area/sync-names-by-floor — Sync Area Names By Floor
- POST /area/zone_status — Get Area Zone Status

## Area group (7)

- DELETE /area_group/delete/{group_id} — Delete Area Group
- GET /area_group/download_csv — Download Csv
- GET /area_group/get/{group_id} — Get Area Group By Id
- GET /area_group/list — List Area Groups
- POST /area_group/create — Create Area Group With Areas
- POST /area_group/upload_csv — Upload Csv
- PUT /area_group/update/{group_id} — Update Area Group

## Configuration (6)

- GET /config/installation — Get Installation Settings
- GET /dashboard/layout — List Dashboard Layouts
- GET /widgets/configuration — List Widget Configuration
- POST /config/installation — Post Installation Settings
- POST /dashboard/layout — Upsert Dashboard Layout
- POST /widgets/configuration — Upsert Widget Configuration

## Custom Dashboard (24)

- DELETE /custom-dashboard/dashboards/{dashboard_id} — Delete User Dashboard
- DELETE /custom-dashboard/dashboards/{dashboard_id}/shares/{share_id} — Delete Dashboard Share
- DELETE /custom-dashboard/widgets/{widget_id} — Delete Dashboard Widget
- GET /custom-dashboard/dashboard-manager — Get Dashboard Manager View
- GET /custom-dashboard/dashboards — Get User Dashboards
- GET /custom-dashboard/dashboards/{dashboard_id} — Get User Dashboard
- GET /custom-dashboard/dashboards/{dashboard_id}/shares — Get Dashboard Share List
- GET /custom-dashboard/metadata — Get Custom Dashboard Metadata
- GET /custom-dashboard/observability — Get Custom Dashboard Observability
- GET /custom-dashboard/templates — Get Accessible Templates
- GET /custom-dashboard/widgets — Get User Widgets
- GET /custom-dashboard/writable-dashboards — Get Writable Dashboard Targets
- POST /custom-dashboard/dashboards — Create User Dashboard
- POST /custom-dashboard/dashboards/{dashboard_id}/duplicate — Duplicate User Dashboard
- POST /custom-dashboard/dashboards/{dashboard_id}/restore — Restore User Dashboard
- POST /custom-dashboard/dashboards/{dashboard_id}/save-as-template — Save Dashboard Template
- POST /custom-dashboard/dashboards/{dashboard_id}/shares — Create Dashboard Share
- POST /custom-dashboard/dashboards/{dashboard_id}/widgets — Create Dashboard Widget
- POST /custom-dashboard/floor-playback/frames — Execute Floor Playback Frames
- POST /custom-dashboard/import-local — Import Local Custom Graphs
- POST /custom-dashboard/query — Execute Custom Dashboard Query
- POST /custom-dashboard/query/batch — Execute Custom Dashboard Query Batch
- POST /custom-dashboard/templates/{template_id}/clone — Clone Dashboard Template
- PUT /custom-dashboard/widgets/{widget_id} — Update Dashboard Widget

## Dashboard Home (1)

- GET /home/dashboard — Get Dashboard Home

## Device Settings (2)

- POST /setting/button_status — Get Button Status
- POST /setting/button_update — Toggle Button

## Edit Scene (2)

- POST /setting/edit — Edit Scene
- POST /setting/scene_status — Scene Status

## Email Settings (3)

- GET /email/list — List Email Server Settings
- POST /email/create — Create Email Server Settings
- POST /email/send-test-email — Send Email Api

## Energy Stats (17)

- GET /dashboard/energy_consumption — Energy Consumption Api
- GET /dashboard/energy_savings — Energy Savings Api
- GET /dashboard/instant_occupancy_count — Instant Occupancy Count Api
- GET /dashboard/light_power_density — Light Power Density
- GET /dashboard/occupancy_by_group — Space Utilization All Groups Api
- GET /dashboard/occupancy_by_group_from_logs — Space Utilization All Groups From Logs Api
- GET /dashboard/occupancy_count — Occupancy Count Api
- GET /dashboard/peak_min_consumption — Peak Min Consumption Api
- GET /dashboard/peak_min_occupancy — Peak Min Occupancy Api
- GET /dashboard/peak_min_occupancy_from_logs — Peak Min Occupancy From Logs Api
- GET /dashboard/saving_by_stratergy — Dashboard Saving By Strategy
- GET /dashboard/space_utilization_per — Space Utilization Api
- GET /dashboard/space_utilization_per_from_logs — Space Utilization From Logs Api
- GET /dashboard/test-missing-data-analysis — Test Missing Data Analysis Api
- GET /dashboard/total_consumption/by_group — Total Consumption By Area Ids
- GET /dashboard/unified_energy_consumption_savings_data — Unified Energy Consumption Savings Data
- POST /dashboard/test-fill-missing-data — Test Fill Missing Data Api

## Exports (20)

- GET /exports/energy_consumption/download — Download Energy Consumption
- GET /exports/energy_savings/download — Download Energy Savings
- GET /exports/instant_occupancy_count/download — Download Instant Occupancy Count
- GET /exports/occupancy_by_group/download — Download Occupancy By Group
- GET /exports/occupancy_by_group_from_logs/download — Download Occupancy By Group From Logs
- GET /exports/occupancy_count/download — Download Occupancy Count
- GET /exports/peak_min_occupancy_from_logs/download — Download Peak Min Occupancy From Logs
- GET /exports/space_utilization_per/download — Download Space Utilization Per
- GET /exports/space_utilization_per_from_logs/download — Download Space Utilization Per From Logs
- GET /exports/total_consumption_by_group/download — Download Total Consumption By Group
- POST /exports/energy_consumption/email — Email Energy Consumption
- POST /exports/energy_savings/email — Email Energy Savings
- POST /exports/instant_occupancy_count/email — Email Instant Occupancy Count
- POST /exports/occupancy_by_group/email — Email Occupancy By Group
- POST /exports/occupancy_by_group_from_logs/email — Email Occupancy By Group From Logs
- POST /exports/occupancy_count/email — Email Occupancy Count
- POST /exports/peak_min_occupancy_from_logs/email — Email Peak Min Occupancy From Logs
- POST /exports/space_utilization_per/email — Email Space Utilization Per
- POST /exports/space_utilization_per_from_logs/email — Email Space Utilization Per From Logs
- POST /exports/total_consumption_by_group/email — Email Total Consumption By Group

## FOFP (5)

- GET /fofp/config — Fofp Get Config
- GET /fofp/layout/{floor_id} — Fofp Get Layout
- POST /fofp/generate-layout — Fofp Generate Layout
- PUT /fofp/config — Fofp Put Config
- PUT /fofp/layout — Fofp Save Layout

## Floor (16)

- DELETE /floor/delete/{floor_id} — Delete Floor
- GET /floor/area_tree/{floor_id} — Get Area Tree
- GET /floor/energy_status — Energy Status
- GET /floor/get/{floor_id} — Get Floor By Id
- GET /floor/light_status — Light Status
- GET /floor/list — List Floors
- GET /floor/occupancy_status — Occupancy Status
- GET /floor/sort-settings — Get Floor Sort Settings
- GET /floor/{floor_id}/plan — Download Floor Plan
- GET /floor/{floor_id}/plan_image — Download Floor Plan Image
- POST /floor/create — Upload Floor
- POST /floor/modify_coordinates — Modify Coordinates
- POST /floor/{floor_id}/sync-zones — Sync Zones Endpoint
- PUT /floor/reorder — Reorder Floor List
- PUT /floor/sort-settings — Update Floor Sort Settings
- PUT /floor/update/{floor_id} — Update Floor

## Help (2)

- GET /help/list — List All Help Files
- POST /help/upload — Upload Or Update Help File

## Home (6)

- GET /home/client — Get Client Content
- GET /home/lutron — Get Lutron Content
- GET /home/project — Get Project Content
- POST /home/client — Set Client Home Page Content
- POST /home/lutron — Set Lutron Home Page Content
- POST /home/project — Set Project Home Page Content

## Intelligence (8)

- DELETE /intelligence/rag/documents/{document_id} — Delete Intelligence Document
- GET /intelligence/overview — Get Intelligence Overview
- GET /intelligence/provider — Get Intelligence Provider Status
- GET /intelligence/rag/documents — List Intelligence Documents
- GET /intelligence/rag/search — Search Intelligence Documents
- POST /intelligence/actions/resolve-driver — Resolve Driver Error
- POST /intelligence/chat — Intelligence Chat
- POST /intelligence/rag/documents — Upload Intelligence Document

## Monitoring (5)

- GET /monitoring/health — Monitoring Health
- GET /monitoring/jobs — Monitoring Jobs
- GET /monitoring/pipeline — Monitoring Pipeline
- GET /monitoring/processors/connectivity — Monitoring Connectivity
- POST /monitoring/ingest — Monitoring Ingest

## Monitoring Dashboard (16)

- GET /monitoring/alerts — Monitoring Alerts
- GET /monitoring/analytics — Monitoring Analytics
- GET /monitoring/components — Monitoring Components
- GET /monitoring/http — Monitoring Http
- GET /monitoring/issues — Monitoring Issues
- GET /monitoring/processors — Monitoring Processors
- GET /monitoring/resources — Monitoring Resources
- GET /monitoring/runtime/abandoned — Monitoring Runtime Abandoned
- GET /monitoring/runtime/events — Monitoring Runtime Events
- GET /monitoring/runtime/restart-counts — Monitoring Runtime Restart Counts
- GET /monitoring/runtime/restarts — Monitoring Runtime Restarts
- GET /monitoring/runtime/supervisor — Monitoring Runtime Supervisor
- GET /monitoring/status — Monitoring Status
- GET /monitoring/summary — Monitoring Summary
- PATCH /monitoring/status — Monitoring Status Update
- POST /monitoring/alerts/{alert_id}/acknowledge — Monitoring Acknowledge Alert

## Monitoring Internal (7)

- GET /monitoring/internal — Ops Overview
- GET /monitoring/internal/bootstrap — Ops Bootstrap
- GET /monitoring/internal/database — Ops Database
- GET /monitoring/internal/gapfill — Ops Gapfill
- GET /monitoring/internal/processors — Ops Processors
- GET /monitoring/internal/runtime — Ops Runtime
- GET /monitoring/internal/snapshot — Ops Snapshot

## Preventive Maintenance (11)

- GET /maintenance/notification-history — List Maintenance Email History
- GET /maintenance/reminders — List Maintenance Reminders
- GET /maintenance/schedules — List Maintenance Schedules
- GET /maintenance/schedules/{schedule_id}/email-draft — Get Maintenance Email Draft
- PATCH /maintenance/schedules/{schedule_id} — Update Maintenance Schedule
- POST /maintenance/reminders/{reminder_id}/hide — Hide Maintenance Reminder
- POST /maintenance/schedules — Create Maintenance Schedule
- POST /maintenance/schedules/{schedule_id}/cancel — Cancel Maintenance Schedule
- POST /maintenance/schedules/{schedule_id}/complete — Complete Maintenance Schedule
- POST /maintenance/schedules/{schedule_id}/confirmation — Set Maintenance Confirmation
- POST /maintenance/schedules/{schedule_id}/send-email — Send Maintenance Email

## Processor (9)

- GET /processor/discover — Discover Lutron
- GET /processor/get/{processor_id} — Get Processor By Id
- GET /processor/leaf_areas — Download Leaf Areas Csv
- GET /processor/list — List All Processors
- GET /processor/list_all — List All Processors Rows
- POST /processor/area_coord — Create Area Coord
- POST /processor/ping_terminal — Ping Terminal Popup
- POST /processor/processor_handshake — Processor Handshake
- POST /processor/toggle_handshake_status — Toggle Handshake Status

## Processor Discovery (2)

- POST /processor_discovery/manual_add — Manual Add Processor
- POST /processor_discovery/scan — Scan Processors By Ip

## Quick Control (6)

- DELETE /quick_control/delete/{control_id} — Delete Quick Control Endpoint
- GET /quick_control/details/{control_id} — Get Quick Control Details
- GET /quick_control/list — List All Quick Controls
- POST /quick_control/create — Create Quick Control
- POST /quick_control/trigger/{quick_control_id} — Trigger Quick Control
- PUT /quick_control/update/{control_id} — Update Quick Control

## Reconciliation (1)

- POST /reconciliation/trigger — Trigger Reconciliation

## Schedule (10)

- DELETE /schedule/delete/{schedule_id} — Delete Schedule Event
- GET /schedule/details — Get Schedule Details
- GET /schedule/groups — Read Schedule Groups
- GET /schedule/list — Get Timeclock Schedule
- POST /schedule/create — Create Schedule Event
- POST /schedule/disable — Disable Schedule Event
- POST /schedule/enable — Enable Schedule Event
- POST /schedule/trigger — Trigger Schedule Event
- POST /schedule/{schedule_id}/reminders/hide — Hide Schedule Reminder
- PUT /schedule/update/{schedule_id} — Update Schedule Event

## Settings (3)

- GET /settings/alerts_display_status — Alerts Display Status
- POST /settings/disable_alerts — Disable Alerts
- POST /settings/maintenance — Maintenance Report

## Update Occupancy (4)

- GET /area/occupancy_setting/{area_id} — Area Occupancy Setting
- GET /area_group/occupancy_setting/{group_id} — Area Group Occupancy Setting
- POST /area_group/update_setting — Update Area Group Occupancy Setting
- POST /occupancy/update_setting — Update Occupancy Setting

## Widget Titles (4)

- GET /widgets/dashboard_chart_order — Read Dashboard Chart Order
- GET /widgets/widget_titles — Get Widget Titles
- POST /widgets/dashboard_chart_order — Save Dashboard Chart Order
- POST /widgets/rename_widget — Rename Widget

## Zone List (4)

- GET /area/tunning_settings — Get Area Tunning Settings
- GET /area/zone_list — List Zones By Area
- GET /area/zones_missing_load_data — Zones Missing Load Data
- POST /area/upload_zonewise_load_csv — Upload Zonewise Load Csv

## Zone Update (3)

- POST /area/zone_on-off — Zone On Off
- POST /area/zone_tuning_update — Zone Tuning Update
- POST /area/zone_update — Zone Update

## auth (4)

- GET /auth/me — Get Current User Profile
- POST /auth/change_password — Change Password
- POST /auth/login — Login
- POST /auth/logout — Logout

## lutron (8)

- GET /theme/ — Get Theme
- GET /theme/application — Get Application Theme
- GET /theme/background — Get Background Image
- GET /theme/heatmap — Get Heatmap Theme
- POST /theme/application — Update Application Theme Bulk
- POST /theme/background — Update Background Image With File
- POST /theme/background_image_clear — Clear Background Image
- POST /theme/heatmap — Update Heatmap Theme Bulk

## untagged (1)

- GET /health — Process Manager Health

## users (6)

- GET /users — List Users
- PATCH /users/update — Patch User
- POST /users/create — Create
- POST /users/delete — Delete User
- PUT /users/update — Patch User
- PUT /users/{email} — Legacy Put User By Email
