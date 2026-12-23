-- ============================================================================
-- W4: Locations / Clients lifecycle — CRUD, soft-delete, bulk, seed protection
-- ============================================================================
-- Extends fims_locations to support full client management (spec §3):
--   • Audit fields — created_at/by, updated_at trigger (who changed what)
--   • Soft delete — deleted_at / deleted_by / deleted_by_name
--     Clients with historical inspections are NEVER hard-deleted, so
--     fims_inspections.location_id references stay valid forever.
--   • Activation flag — is_active supports bulk activate / deactivate
--   • Filterable top-level columns — address, supervisor_id (the full
--     location object still lives in `data` JSONB, these support SQL filters)
--   • Source marker — 'seed' (from the official Excel list) vs 'app'
--     (created/edited by a user in production). Rule enforced by the app:
--     seed sync may INSERT missing seed clients and UPDATE seed rows only;
--     it must NEVER overwrite a row whose source is 'app' and whose data
--     was edited in production (seed protection).
--
-- Idempotent: safe to run multiple times (IF NOT EXISTS / DROP IF EXISTS).
--
-- Run this in: Supabase SQL Editor (Production + Test projects).
-- ============================================================================

-- ─── 1) Lifecycle + audit columns ──────────────────────────────
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS updated_at      TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS is_active      BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS created_by     TEXT;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS created_by_name TEXT;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMPTZ;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS deleted_by     TEXT;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS deleted_by_name TEXT;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS supervisor_id   TEXT;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS address        TEXT;
ALTER TABLE public.fims_locations ADD COLUMN IF NOT EXISTS source         TEXT NOT NULL DEFAULT 'app';

-- ─── 2) Backfill: extract filterable fields from data JSONB ────
UPDATE public.fims_locations
SET supervisor_id = COALESCE(supervisor_id, data->>'supervisor_id'),
    address       = COALESCE(address,       data->>'address')
WHERE data IS NOT NULL
  AND (supervisor_id IS NULL OR address IS NULL);

-- ─── 3) Indexes ────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_fims_locations_active      ON public.fims_locations (is_active) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_fims_locations_name_lower  ON public.fims_locations (lower(name));
CREATE INDEX IF NOT EXISTS idx_fims_locations_supervisor ON public.fims_locations (supervisor_id);
CREATE INDEX IF NOT EXISTS idx_fims_locations_deleted    ON public.fims_locations (deleted_at);

-- ─── 4) updated_at trigger (same pattern as fims_capa) ─────────
CREATE OR REPLACE FUNCTION public.fims_locations_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fims_locations_updated_at ON public.fims_locations;
CREATE TRIGGER trg_fims_locations_updated_at
  BEFORE UPDATE ON public.fims_locations
  FOR EACH ROW EXECUTE FUNCTION public.fims_locations_set_updated_at();

-- ─── 5) RLS + permissive policies (matches fims_capa pattern) ───
-- App writes happen client-side with the anon key (upsert from
-- dataService.syncLocations), so policies mirror fims_capa W3 exactly.
ALTER TABLE public.fims_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "locations_select_all" ON public.fims_locations;
DROP POLICY IF EXISTS "locations_insert_all" ON public.fims_locations;
DROP POLICY IF EXISTS "locations_update_all" ON public.fims_locations;
DROP POLICY IF EXISTS "locations_delete_all" ON public.fims_locations;

CREATE POLICY "locations_select_all" ON public.fims_locations
  FOR SELECT USING (true);

CREATE POLICY "locations_insert_all" ON public.fims_locations
  FOR INSERT WITH CHECK (true);

CREATE POLICY "locations_update_all" ON public.fims_locations
  FOR UPDATE USING (true) WITH CHECK (true);

CREATE POLICY "locations_delete_all" ON public.fims_locations
  FOR DELETE USING (true);
