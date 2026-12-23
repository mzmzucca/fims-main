// /src/services/capaService.js
// ============================================================================
// CAPA (Corrective Action Preventive Action) tracking service.
// Creates, fetches, updates, and closes corrective actions for critical
// inspection defects (items scored 1-2).
//
// FASE 5 (consolidação): lifecycle completo de investigação
//   open → under_investigation → action_required → in_progress →
//   pending_verification → closed (ou cancelled; overdue em qualquer fase
//   activa se due_at passar)
//   • Investigação: problem statement, 5 Whys, RCA (+categoria), fishbone,
//     ações imediata/corretiva/preventiva, responsável da ação.
//   • Evidência OBRIGATÓRIA ANTES/DEPOIS para fechar (comparação lado a lado).
//   • Verificador ≠ executor (validado aqui + trigger SQL fims_capa_verify_guard).
//   • Linha do tempo: fims_capa_history (transições auto-logadas por trigger;
//     eventos de investigação/evidência logados aqui).
// ============================================================================

import { supabase } from '../lib/supabase.js';
import { computeDueAt, sectionNameOf } from '../lib/defectLogic.js';

const TABLE = 'fims_capa';
const HISTORY_TABLE = 'fims_capa_history';

// CAPA status constants — FASE 5 lifecycle
export const CAPA_STATUS = Object.freeze({
  OPEN:                 'open',
  UNDER_INVESTIGATION:  'under_investigation',
  ACTION_REQUIRED:      'action_required',
  IN_PROGRESS:          'in_progress',
  PENDING_VERIFICATION: 'pending_verification',
  CLOSED:               'closed',
  OVERDUE:              'overdue',
  CANCELLED:            'cancelled',
});

export const CAPA_STATUS_LABELS = Object.freeze({
  [CAPA_STATUS.OPEN]:                 { label: 'Aberta',               color: '#EF9F27', cls: 'badge-warning' },
  [CAPA_STATUS.UNDER_INVESTIGATION]:  { label: 'Em Investigação',      color: '#7C3AED', cls: 'badge-progress' },
  [CAPA_STATUS.ACTION_REQUIRED]:      { label: 'Ação Requerida',       color: '#BA7517', cls: 'badge-warning' },
  [CAPA_STATUS.IN_PROGRESS]:          { label: 'Em Curso',             color: '#378ADD', cls: 'badge-progress' },
  [CAPA_STATUS.PENDING_VERIFICATION]: { label: 'Verificação Pendente', color: '#0F6E56', cls: 'badge-reviewed' },
  [CAPA_STATUS.CLOSED]:               { label: 'Fechada',              color: '#0F6E56', cls: 'badge-reviewed' },
  [CAPA_STATUS.OVERDUE]:              { label: 'Atrasada',             color: '#A32D2D', cls: 'badge-critical' },
  [CAPA_STATUS.CANCELLED]:            { label: 'Cancelada',            color: '#888888', cls: 'badge-closed' },
});

// FASE 5: categorias de causa raiz (RCA / fishbone)
export const RCA_CATEGORIES = Object.freeze([
  'Método',
  'Máquina / Equipamento',
  'Material',
  'Mão de obra / Pessoas',
  'Medição',
  'Meio ambiente',
]);

export const capaService = {
  // ─── Generate CAPA rows on inspection submit ──────────────────
  // Creates one CAPA per item with score ≤ 2. Idempotent: if CAPAs already
  // exist for this inspection + item, they are NOT duplicated.
  //
  // @param {object} inspection - the submitted inspection (must have items, inspector_id, etc.)
  // @param {object} currentUser - the user who submitted (for audit)
  // @returns { created: number, skipped: number, capas: array }
  async generateForInspection(inspection, currentUser) {
    if (!inspection || !inspection.id || !inspection.items) {
      return { created: 0, skipped: 0, capas: [], error: 'invalid inspection' };
    }

    const lowScoreItems = inspection.items.filter(
      (i) => i.score !== null && i.score !== undefined && i.score <= 2
    );

    if (lowScoreItems.length === 0) {
      return { created: 0, skipped: 0, capas: [] };
    }

    // Check for existing CAPAs for this inspection (idempotency)
    const { data: existing } = await supabase
      .from(TABLE)
      .select('item_id, status')
      .eq('inspection_id', String(inspection.id));

    const existingItemIds = new Set((existing || []).map((c) => String(c.item_id)));

    // Build new CAPA rows for items that don't already have one
    const dueAt = computeDueAt(new Date().toISOString());
    const newCapas = lowScoreItems
      .filter((item) => !existingItemIds.has(String(item.id)))
      .map((item) => ({
        id: `capa_${inspection.id}_${item.id}_${Date.now().toString(36)}`,
        inspection_id: String(inspection.id),
        item_id: String(item.id),
        item_label: item.label || item.text || 'Item sem nome',
        section_id: String(item.section_id || ''),
        section_name: sectionNameOf(inspection, item.section_id),
        location_name: inspection.location_name || null,
        location_id: inspection.location_id ? String(inspection.location_id) : null,
        assigned_to: String(inspection.inspector_id || ''),
        assigned_name: inspection.inspector_name || null,
        due_at: dueAt,
        status: CAPA_STATUS.OPEN,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }));

    let created = 0;
    if (newCapas.length > 0) {
      const { error } = await supabase.from(TABLE).insert(newCapas);
      if (error) {
        console.warn('[capaService] insert error:', error.message);
        return { created: 0, skipped: lowScoreItems.length, capas: [], error: error.message };
      }
      created = newCapas.length;
    }

    console.log(`[capaService] Generated ${created} CAPAs for inspection ${inspection.id} (${existingItemIds.size} already existed)`);
    return {
      created,
      skipped: lowScoreItems.length - created,
      capas: newCapas,
    };
  },

  // ─── Fetch CAPAs with optional filters ────────────────────────
  async fetchCapas({ status, assignedTo, inspectionId, limit = 200 } = {}) {
    try {
      let query = supabase
        .from(TABLE)
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (status) query = query.eq('status', status);
      if (assignedTo) query = query.eq('assigned_to', String(assignedTo));
      if (inspectionId) query = query.eq('inspection_id', String(inspectionId));

      const { data, error } = await query;
      if (error) {
        console.warn('[capaService] fetchCapas error:', error.message);
        return { success: false, capas: [] };
      }
      return { success: true, capas: data || [] };
    } catch (e) {
      console.error('[capaService] fetchCapas exception:', e);
      return { success: false, capas: [] };
    }
  },

  // ─── Fetch CAPAs for a specific inspector ─────────────────────
  async fetchForInspector(userId) {
    return this.fetchCapas({ assignedTo: userId });
  },

  // ─── Fetch CAPAs for a specific inspection ────────────────────
  async fetchForInspection(inspectionId) {
    return this.fetchCapas({ inspectionId });
  },

  // ─── FASE 5: linha do tempo (fims_capa_history) ──────────────
  // Transições de estado são logadas automaticamente por trigger SQL;
  // a app loga explicitamente eventos de investigação/evidência.
  async addHistory(capaId, event, { actorId = null, actorName = null, detail = null } = {}) {
    try {
      const { error } = await supabase.from(HISTORY_TABLE).insert([{
        capa_id: String(capaId),
        event,
        actor_id: actorId || null,
        actor_name: actorName || null,
        detail: detail || null,
      }]);
      return !error;
    } catch (e) {
      // Pré-migração W5: tabela pode não existir — nunca bloqueia o fluxo
      console.warn('[capaService] addHistory skipped:', e?.message);
      return false;
    }
  },

  async fetchHistory(capaId) {
    try {
      const { data, error } = await supabase
        .from(HISTORY_TABLE)
        .select('*')
        .eq('capa_id', String(capaId))
        .order('created_at', { ascending: true })
        .limit(300);
      if (error) return { success: false, history: [] };
      return { success: true, history: data || [] };
    } catch (e) {
      return { success: false, history: [] };
    }
  },

  // ─── FASE 5: guardar investigação (5 Whys, RCA, fishbone, ações) ────
  async saveInvestigation(id, fields, currentUser) {
    try {
      const allowed = [
        'problem_statement', 'why_1', 'why_2', 'why_3', 'why_4', 'why_5',
        'root_cause', 'root_cause_category', 'fishbone_data',
        'immediate_action', 'corrective_action', 'preventive_action',
        'action_owner', 'action_owner_name', 'action_due_at',
      ];
      const updates = { updated_at: new Date().toISOString() };
      allowed.forEach((k) => {
        if (fields[k] !== undefined) updates[k] = fields[k] === '' ? null : fields[k];
      });
      const { error } = await supabase.from(TABLE).update(updates).eq('id', String(id));
      if (error) {
        console.warn('[capaService] saveInvestigation error:', error.message);
        return { success: false, error: error.message };
      }
      await this.addHistory(id, 'investigation_updated', {
        actorId: currentUser?.id,
        actorName: currentUser?.name,
        detail: { fields: Object.keys(updates).filter((k) => k !== 'updated_at') },
      });
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // ─── FASE 5: evidência ANTES/DEPOIS (fotos + nota) ────────────────
  // Após ANTES + DEPOIS, a CAPA avança para pending_verification.
  async submitEvidence(id, { kind, photoPath, note }, currentUser) {
    try {
      const kindNorm = kind === 'after' ? 'after' : 'before';
      const updates = { updated_at: new Date().toISOString() };
      if (kindNorm === 'before') {
        updates.before_evidence_path = photoPath || null;
        updates.before_evidence_note = note || null;
        updates.before_evidence_at = new Date().toISOString();
      } else {
        updates.after_evidence_path = photoPath || null;
        updates.after_evidence_note = note || null;
        updates.after_evidence_at = new Date().toISOString();
      }

      // Lifecycle: com as duas evidências → aguarda verificação
      const { data: cur, error: eCur } = await supabase
        .from(TABLE)
        .select('status, before_evidence_path, before_evidence_note')
        .eq('id', String(id))
        .single();
      if (eCur) return { success: false, error: eCur.message };
      const hasBefore = kindNorm === 'before'
        ? true
        : !!(cur.before_evidence_path || cur.before_evidence_note);
      const activeStatuses = [
        CAPA_STATUS.OPEN, CAPA_STATUS.UNDER_INVESTIGATION, CAPA_STATUS.ACTION_REQUIRED,
        CAPA_STATUS.IN_PROGRESS, CAPA_STATUS.OVERDUE,
      ];
      if (kindNorm === 'after' && hasBefore && activeStatuses.includes(cur.status)) {
        updates.status = CAPA_STATUS.PENDING_VERIFICATION;
      }

      const { error } = await supabase.from(TABLE).update(updates).eq('id', String(id));
      if (error) {
        console.warn('[capaService] submitEvidence error:', error.message);
        return { success: false, error: error.message };
      }
      await this.addHistory(id, kindNorm === 'before' ? 'evidence_before_added' : 'evidence_after_added', {
        actorId: currentUser?.id,
        actorName: currentUser?.name,
        detail: { hasPhoto: !!photoPath, hasNote: !!note },
      });
      return { success: true, status: updates.status || null };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // ─── Update CAPA status (e.g. open → in_progress) ─────────────
  async updateStatus(id, newStatus, currentUser) {
    try {
      const updates = {
        status: newStatus,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from(TABLE)
        .update(updates)
        .eq('id', String(id));
      if (error) {
        console.warn('[capaService] updateStatus error:', error.message);
        return { success: false, error: error.message };
      }
      console.log(`[capaService] CAPA ${id} → ${newStatus}`);
      return { success: true };
    } catch (e) {
      console.error('[capaService] updateStatus exception:', e);
      return { success: false, error: e.message };
    }
  },

  // ─── Add evidence (photo + note) and mark in_progress ─────────
  async addEvidence(id, { evidencePhotoPath, evidenceNote }, currentUser) {
    try {
      const updates = {
        status: CAPA_STATUS.IN_PROGRESS,
        evidence_photo_path: evidencePhotoPath || null,
        evidence_note: evidenceNote || null,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from(TABLE)
        .update(updates)
        .eq('id', String(id));
      if (error) {
        console.warn('[capaService] addEvidence error:', error.message);
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (e) {
      console.error('[capaService] addEvidence exception:', e);
      return { success: false, error: e.message };
    }
  },

  // ─── Close a CAPA (supervisor/admin verifies) ─────────────────
  async closeCapa(id, { closureNote, closedBy, closedByName, verificationNote }) {
    try {
      // FASE 5: fecho OBRIGA evidências ANTES + DEPOIS (comparação lado a lado)
      const { data: capa, error: eCapa } = await supabase
        .from(TABLE)
        .select('status, assigned_to, before_evidence_path, before_evidence_note, after_evidence_path, after_evidence_note, evidence_note, evidence_photo_path')
        .eq('id', String(id))
        .single();
      if (eCapa) return { success: false, error: eCapa.message };

      // Evidências obrigatórias (linhas legadas: evidence_note/photo conta como ANTES)
      const hasBefore = !!(capa.before_evidence_path || capa.before_evidence_note || capa.evidence_note || capa.evidence_photo_path);
      const hasAfter = !!(capa.after_evidence_path || capa.after_evidence_note);
      if (!hasBefore) return { success: false, error: 'Evidência ANTES é obrigatória antes do fecho.' };
      if (!hasAfter) return { success: false, error: 'Evidência DEPOIS é obrigatória antes do fecho.' };

      // Verificador ≠ executor
      if (closedBy && capa.assigned_to && String(closedBy) === String(capa.assigned_to)) {
        return { success: false, error: 'O verificador não pode ser o executor desta CAPA.' };
      }

      const now = new Date().toISOString();
      const updates = {
        status: CAPA_STATUS.CLOSED,
        closed_at: now,
        closed_by: closedBy || null,
        closed_by_name: closedByName || null,
        closure_note: closureNote || null,
        verified_by: closedBy || null,
        verified_by_name: closedByName || null,
        verified_at: now,
        verification_note: verificationNote || closureNote || null,
        updated_at: now,
      };
      const { error } = await supabase
        .from(TABLE)
        .update(updates)
        .eq('id', String(id));
      if (error) {
        const msg = (error.message || '').includes('FIMS_CAPA_VERIFY')
          ? 'O verificador não pode ser o executor desta CAPA.'
          : error.message;
        console.warn('[capaService] closeCapa error:', error.message);
        return { success: false, error: msg };
      }
      console.log(`[capaService] CAPA ${id} closed by ${closedByName || closedBy}`);
      return { success: true };
    } catch (e) {
      console.error('[capaService] closeCapa exception:', e);
      return { success: false, error: e.message };
    }
  },

  // ─── Cancel a CAPA (admin only, e.g. false positive) ──────────
  async cancelCapa(id, { reason, cancelledBy }) {
    try {
      const updates = {
        status: CAPA_STATUS.CANCELLED,
        closure_note: reason || 'Cancelled',
        closed_at: new Date().toISOString(),
        closed_by: cancelledBy,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from(TABLE)
        .update(updates)
        .eq('id', String(id));
      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },

  // ─── Mark overdue CAPAs (calls the SQL function) ──────────────
  async markOverdue() {
    try {
      const { data, error } = await supabase.rpc('fims_capa_mark_overdue');
      if (error) {
        console.warn('[capaService] markOverdue error:', error.message);
        return { success: false, count: 0 };
      }
      const count = typeof data === 'number' ? data : 0;
      if (count > 0) console.log(`[capaService] ${count} CAPA(s) marked overdue`);
      return { success: true, count };
    } catch (e) {
      console.error('[capaService] markOverdue exception:', e);
      return { success: false, count: 0 };
    }
  },

  // ─── Summary stats for dashboards ─────────────────────────────
  async getSummary(assignedTo = null) {
    try {
      let query = supabase.from(TABLE).select('status');
      if (assignedTo) query = query.eq('assigned_to', String(assignedTo));
      const { data, error } = await query;
      if (error) return { success: false, summary: {} };
      const rows = data || [];
      const count = (s) => rows.filter((r) => r.status === s).length;
      const summary = {
        total: rows.length,
        open: count(CAPA_STATUS.OPEN),
        under_investigation: count(CAPA_STATUS.UNDER_INVESTIGATION),
        action_required: count(CAPA_STATUS.ACTION_REQUIRED),
        in_progress: count(CAPA_STATUS.IN_PROGRESS),
        pending_verification: count(CAPA_STATUS.PENDING_VERIFICATION),
        closed: count(CAPA_STATUS.CLOSED),
        overdue: count(CAPA_STATUS.OVERDUE),
        cancelled: count(CAPA_STATUS.CANCELLED),
      };
      summary.open_or_overdue =
        summary.open + summary.under_investigation + summary.action_required +
        summary.in_progress + summary.overdue;
      return { success: true, summary };
    } catch (e) {
      return { success: false, summary: {} };
    }
  },
};
