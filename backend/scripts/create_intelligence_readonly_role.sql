\set ON_ERROR_STOP on

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'lumyn_intelligence_ro'
    ) THEN
        CREATE ROLE lumyn_intelligence_ro
            LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
    END IF;
END
$$;

ALTER ROLE lumyn_intelligence_ro
    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
ALTER ROLE lumyn_intelligence_ro SET default_transaction_read_only = on;

DO $$
DECLARE
    parent_role text;
BEGIN
    FOR parent_role IN
        SELECT roles.rolname
        FROM pg_catalog.pg_auth_members AS memberships
        JOIN pg_catalog.pg_roles AS roles ON roles.oid = memberships.roleid
        WHERE memberships.member = 'lumyn_intelligence_ro'::regrole
    LOOP
        EXECUTE format('REVOKE %I FROM lumyn_intelligence_ro', parent_role);
    END LOOP;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_database
        WHERE datname = 'lutron'
          AND datdba = 'lumyn_intelligence_ro'::regrole
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro must not own the lutron database';
    END IF;
END
$$;

\getenv intelligence_role_password LUMYN_INTELLIGENCE_DB_PASSWORD
\if :{?intelligence_role_password}
SELECT format(
    'ALTER ROLE %I WITH PASSWORD %L',
    'lumyn_intelligence_ro',
    :'intelligence_role_password'
)
\gexec
\else
\password lumyn_intelligence_ro
\endif
\unset intelligence_role_password

REVOKE ALL PRIVILEGES ON DATABASE lutron FROM lumyn_intelligence_ro;
GRANT CONNECT ON DATABASE lutron TO lumyn_intelligence_ro;
\connect lutron

REVOKE ALL PRIVILEGES ON SCHEMA public FROM lumyn_intelligence_ro;
GRANT USAGE ON SCHEMA public TO lumyn_intelligence_ro;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM lumyn_intelligence_ro;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM lumyn_intelligence_ro;
GRANT SELECT ON TABLE
    public.user_permissions,
    public.floors,
    public.floor_proc_mapping,
    public.processor,
    public.areas,
    public.area_occupancy_stats,
    public.area_energy_stats,
    public.sensors_and_modules,
    public.drivers,
    public.schedules,
    public.schedule_groups,
    public.quick_control_areas,
    public.quick_control_area_actions,
    public.area_groups,
    public.area_group_mappings,
    public.alert_acknowledgements,
    public.occupancy_logs,
    public.space_utilization_daily_fact,
    public.space_utilization_hourly_fact
TO lumyn_intelligence_ro;

GRANT SELECT (area_id, instantaneous_power, updated_at, id)
ON TABLE public.current_area_status
TO lumyn_intelligence_ro;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_namespace AS schemas
        WHERE schemas.nspname NOT IN ('public', 'pg_catalog', 'information_schema')
          AND schemas.nspname NOT LIKE 'pg\_%' ESCAPE '\'
          AND (
              has_schema_privilege('lumyn_intelligence_ro', schemas.oid, 'USAGE')
              OR has_schema_privilege('lumyn_intelligence_ro', schemas.oid, 'CREATE')
          )
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro has access to a non-approved schema';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS objects
        WHERE objects.relnamespace = 'public'::regnamespace
          AND objects.relkind IN ('r', 'p', 'v', 'm', 'f')
          AND objects.relname NOT IN (
              'user_permissions',
              'floors',
              'floor_proc_mapping',
              'processor',
              'areas',
              'area_occupancy_stats',
              'area_energy_stats',
              'sensors_and_modules',
              'drivers',
              'schedules',
              'schedule_groups',
              'quick_control_areas',
              'quick_control_area_actions',
              'area_groups',
              'area_group_mappings',
              'alert_acknowledgements',
              'occupancy_logs',
              'current_area_status',
              'space_utilization_daily_fact',
              'space_utilization_hourly_fact'
          )
          AND (
                has_table_privilege('lumyn_intelligence_ro', objects.oid, 'SELECT')
                OR has_table_privilege('lumyn_intelligence_ro', objects.oid, 'INSERT')
                OR has_table_privilege('lumyn_intelligence_ro', objects.oid, 'UPDATE')
                OR has_table_privilege('lumyn_intelligence_ro', objects.oid, 'DELETE')
                OR has_table_privilege('lumyn_intelligence_ro', objects.oid, 'TRUNCATE')
                OR has_table_privilege('lumyn_intelligence_ro', objects.oid, 'REFERENCES')
                OR has_table_privilege('lumyn_intelligence_ro', objects.oid, 'TRIGGER')
                OR has_any_column_privilege('lumyn_intelligence_ro', objects.oid, 'SELECT')
                OR has_any_column_privilege('lumyn_intelligence_ro', objects.oid, 'INSERT')
                OR has_any_column_privilege('lumyn_intelligence_ro', objects.oid, 'UPDATE')
                OR has_any_column_privilege('lumyn_intelligence_ro', objects.oid, 'REFERENCES')
            )
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro has access to non-approved tables in public; remove PUBLIC or inherited grants';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS objects
        WHERE objects.relnamespace = 'public'::regnamespace
          AND objects.relkind = 'S'
          AND (
              has_sequence_privilege('lumyn_intelligence_ro', objects.oid, 'USAGE')
              OR has_sequence_privilege('lumyn_intelligence_ro', objects.oid, 'SELECT')
              OR has_sequence_privilege('lumyn_intelligence_ro', objects.oid, 'UPDATE')
          )
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro has access to sequences in public; remove PUBLIC or inherited grants';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS functions
        WHERE functions.pronamespace = 'public'::regnamespace
          AND has_function_privilege('lumyn_intelligence_ro', functions.oid, 'EXECUTE')
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro can execute public functions; remove PUBLIC or inherited grants';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_namespace AS schemas
        WHERE schemas.nspname NOT IN ('pg_catalog', 'information_schema')
          AND schemas.nspname NOT LIKE 'pg\_%' ESCAPE '\'
          AND schemas.nspowner = 'lumyn_intelligence_ro'::regrole
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro must not own application schemas';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS objects
        JOIN pg_catalog.pg_namespace AS schemas ON schemas.oid = objects.relnamespace
        WHERE schemas.nspname NOT IN ('pg_catalog', 'information_schema')
          AND schemas.nspname NOT LIKE 'pg\_%' ESCAPE '\'
          AND objects.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
          AND objects.relowner = 'lumyn_intelligence_ro'::regrole
    ) THEN
        RAISE EXCEPTION 'lumyn_intelligence_ro must not own application objects';
    END IF;
END
$$;
