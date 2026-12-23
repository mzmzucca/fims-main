-- ============================================================================
-- W5: CAPA INVESTIGATION + HISTORY (Fase 5 — consolidação CAPA)
-- ============================================================================
-- Extends fims_capa (W3) with:
--   1. Full investigation lifecycle:
--      open → under_investigation → action_required → in_progress →
--      pending_verification → closed (ou cancelled)
--   2. Investigation fields: problem statement, 5 Whys, root cause (+category),
--      fishbone data, immediate/corrective/preventive actions, action owner.
--   3. Mandatory BEFORE/AFTER evidence (side-by-side comparison on closure).
--   4. Verification audit: verifier ≠ executor (SQL trigger enforced).
--   5. fims_capa_history: append-only activity timeline (auto-logged on
--      status change by trigger; backfilled for legacy rows).
--
-- Idempotent. Run in: Supabase SQL Editor (Production + both staging projects)
-- ============================================================================

-- ─── 1) STATUS LIFECYCLE — expand CHECK constraint ───────────────────────────
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT conname INTO v_con
  FROM pg_constraint
  WHERE conrelid = 'public.fims_capa'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%status%'
  ORDER BY conname
  LIMIT 1;
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.fims_capa DROP CONSTRAINT %I', v_con);
  END IF;
END $$;

ALTER TABLE public.fims_capa
  ADD CONSTRAINT fims_capa_status_check
  CHECK (status IN (
    'open', 'under_investigation', 'action_required', 'in_progress',
    'pending_verification', 'closed', 'overdue', 'cancelled'
  ));

-- ─── 2) INVESTIGATION + EVIDENCE + VERIFICATION FIELDS ──────────────────────
ALTER TABLE public.fims_capa
  -- Investigation (RCA)
  ADD COLUMN IF NOT EXISTS problem_statement    TEXT,
  ADD COLUMN IF NOT EXISTS why_1                TEXT,
  ADD COLUMN IF NOT EXISTS why_2                TEXT,
  ADD COLUMN IF NOT EXISTS why_3                TEXT,
  ADD COLUMN IF NOT EXISTS why_4                TEXT,
  ADD COLUMN IF NOT EXISTS why_5                TEXT,
  ADD COLUMN IF NOT EXISTS root_cause           TEXT,
  ADD COLUMN IF NOT EXISTS root_cause_category  TEXT,
  ADD COLUMN IF NOT EXISTS fishbone_data        JSONB,
  -- Actions
  ADD COLUMN IF NOT EXISTS immediate_action     TEXT,
  ADD COLUMN IF NOT EXISTS corrective_action    TEXT,
  ADD COLUMN IF NOT EXISTS preventive_action    TEXT,
  ADD COLUMN IF NOT EXISTS action_owner         TEXT,
  ADD COLUMN IF NOT EXISTS action_owner_name    TEXT,
  ADD COLUMN IF NOT EXISTS action_due_at        TIMESTAMPTZ,
  -- Evidence (BEFORE / AFTER — comparação obrigatória no fecho)
  ADD COLUMN IF NOT EXISTS before_evidence_path TEXT,
  ADD COLUMN IF NOT EXISTS before_evidence_note TEXT,
  ADD COLUMN IF NOT EXISTS before_evidence_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS after_evidence_path  TEXT,
  ADD COLUMN IF NOT EXISTS after_evidence_note  TEXT,
  ADD COLUMN IF NOT EXISTS after_evidence_at    TIMESTAMPTZ,
  -- Verification (verificador ≠ executor)
  ADD COLUMN IF NOT EXISTS verified_by          TEXT,
  ADD COLUMN IF NOT EXISTS verified_by_name     TEXT,
  ADD COLUMN IF NOT EXISTS verified_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verification_note    TEXT;

CREATE INDEX IF NOT EXISTS idx_fims_capa_root_cause ON public.fims_capa (root_cause_category) WHERE root_cause_category IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fims_capa_verified   ON public.fims_capa (verified_by) WHERE verified_by IS NOT NULL;

-- ─── 3) fims_capa_history — linha do tempo (append-only) ─────────────────────
CREATE TABLE IF NOT EXISTS public.fims_capa_history (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  capa_id    TEXT NOT NULL,
  event      TEXT NOT NULL,
  actor_id   TEXT,
  actor_name TEXT,
  detail     JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fims_capa_history_capa
  ON public.fims_capa_history (capa_id, created_at);

ALTER TABLE public.fims_capa_history ENABLE ROW LEVEL SECURITY;

-- Políticas idempotentes (o script pode ser re-executado para reparar uma
-- aplicação parcial — DROP IF EXISTS + CREATE dentro de um bloco DO).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'fims_capa_history' AND policyname = 'capa_history_select_all') THEN
    CREATE POLICY "capa_history_select_all" ON public.fims_capa_history
      FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'fims_capa_history' AND policyname = 'capa_history_insert_all') THEN
    CREATE POLICY "capa_history_insert_all" ON public.fims_capa_history
      FOR INSERT WITH CHECK (true);
  END IF;
END $$;

GRANT SELECT, INSERT ON public.fims_capa_history TO anon, authenticated;

-- ─── 4) TRIGGER: auto-log de transições de estado ────────────────────────────
-- O utilizador autentica no app; o actor fica registado quando disponível
-- (fecho → closed_by, verificação → verified_by) e como 'system' caso contrário.
CREATE OR REPLACE FUNCTION public.fims_capa_history_auto()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_actor_id   TEXT;
  v_actor_name TEXT;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_actor_id   := COALESCE(NEW.verified_by, NEW.closed_by);
    v_actor_name := COALESCE(NEW.verified_by_name, NEW.closed_by_name);
    INSERT INTO public.fims_capa_history (capa_id, event, actor_id, actor_name, detail)
    VALUES (
      NEW.id,
      'status_changed',
      v_actor_id,
      v_actor_name,
      jsonb_build_object('from', OLD.status, 'to', NEW.status)
    );
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_fims_capa_history_auto ON public.fims_capa;
CREATE TRIGGER trg_fims_capa_history_auto
  AFTER UPDATE ON public.fims_capa
  FOR EACH ROW EXECUTE FUNCTION public.fims_capa_history_auto();

-- ─── 5) TRIGGER: verificador ≠ executor ──────────────────────────────────────
-- O utilizador que fecha/verifica uma CAPA não pode ser o executor atribuído.
CREATE OR REPLACE FUNCTION public.fims_capa_verify_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'closed'
     AND OLD.status IS DISTINCT FROM 'closed'
     AND NEW.closed_by IS NOT NULL
     AND NEW.assigned_to IS NOT NULL
     AND NEW.closed_by = NEW.assigned_to THEN
    RAISE EXCEPTION 'FIMS_CAPA_VERIFY: o verificador (%) não pode ser o executor da CAPA %', NEW.closed_by, NEW.id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_fims_capa_verify_guard ON public.fims_capa;
CREATE TRIGGER trg_fims_capa_verify_guard
  BEFORE UPDATE ON public.fims_capa
  FOR EACH ROW EXECUTE FUNCTION public.fims_capa_verify_guard();

-- ─── 6) fims_capa_mark_overdue — inclui os novos estados activos ─────────────
CREATE OR REPLACE FUNCTION public.fims_capa_mark_overdue()
RETURNS INTEGER AS $$
DECLARE
  affected_count INTEGER;
BEGIN
  UPDATE public.fims_capa
  SET status = 'overdue'
  WHERE status IN ('open', 'under_investigation', 'action_required', 'in_progress')
    AND due_at < NOW();
  GET DIAGNOSTICS affected_count = ROW_COUNT;
  RETURN affected_count;
END $$;
LANGUAGE plpgsql;

-- ─── 7) BACKFILL — linha do tempo das CAPAs legadas (created + closed) ───────
INSERT INTO public.fims_capa_history (capa_id, event, actor_id, actor_name, detail, created_at)
SELECT c.id, 'created', c.assigned_to, c.assigned_name,
       jsonb_build_object('status', 'open', 'backfill', true), c.created_at
FROM public.fims_capa c
WHERE NOT EXISTS (
  SELECT 1 FROM public.fims_capa_history h
  WHERE h.capa_id = c.id AND h.event = 'created'
);

INSERT INTO public.fims_capa_history (capa_id, event, actor_id, actor_name, detail, created_at)
SELECT c.id,
       CASE WHEN c.status = 'cancelled' THEN 'cancelled' ELSE 'closed' END,
       c.closed_by, c.closed_by_name,
       jsonb_build_object('status', c.status, 'backfill', true), c.closed_at
FROM public.fims_capa c
WHERE c.closed_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.fims_capa_history h
    WHERE h.capa_id = c.id
      AND h.event IN ('closed', 'cancelled', 'status_changed')
      AND h.created_at >= c.closed_at - interval '1 second'
      AND h.created_at <= c.closed_at + interval '1 second'
  );

-- ─── 8) RLS das políticas W3 mantém-se (select/insert/update all = true) ─────
-- Nenhuma alteração: a app faz controlo de acesso por role no cliente e os
-- RPC/triggers garantem as regras de negócio (verificador ≠ executor).
