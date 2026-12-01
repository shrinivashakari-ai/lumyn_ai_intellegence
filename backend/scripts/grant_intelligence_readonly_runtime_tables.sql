\set ON_ERROR_STOP on
\connect lutron

GRANT SELECT ON TABLE
    public.schedules,
    public.schedule_groups,
    public.quick_control_areas,
    public.quick_control_area_actions,
    public.area_groups,
    public.area_group_mappings,
    public.alert_acknowledgements
TO lumyn_intelligence_ro;

GRANT SELECT (area_id, instantaneous_power, updated_at, id)
ON TABLE public.current_area_status
TO lumyn_intelligence_ro;

SELECT table_name,
       CASE
           WHEN table_name = 'current_area_status' THEN
               has_column_privilege(
                   'lumyn_intelligence_ro',
                   'public.current_area_status',
                   'area_id',
                   'SELECT'
               )
               AND has_column_privilege(
                   'lumyn_intelligence_ro',
                   'public.current_area_status',
                   'instantaneous_power',
                   'SELECT'
               )
               AND has_column_privilege(
                   'lumyn_intelligence_ro',
                   'public.current_area_status',
                   'updated_at',
                   'SELECT'
               )
               AND has_column_privilege(
                   'lumyn_intelligence_ro',
                   'public.current_area_status',
                   'id',
                   'SELECT'
               )
           ELSE has_table_privilege(
               'lumyn_intelligence_ro',
               format('public.%I', table_name),
               'SELECT'
           )
       END AS readable
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
      'schedules',
      'schedule_groups',
      'quick_control_areas',
      'quick_control_area_actions',
      'area_groups',
      'area_group_mappings',
      'alert_acknowledgements',
      'current_area_status'
  )
ORDER BY table_name;
