import { logService } from './logService';

// ============================================================================
// FASE 4 — LEMBRETES COM LIFECYCLE
// Antes: um throttle global de 1h repetia o MESMO log a cada hora enquanto a
// inspeção estivesse pendente (spam de lembretes sem estado por inspeção).
// Agora: estado por inspeção em localStorage (fims_reminder_state):
//   • cada tipo de lembrete (due / overdue / review) dispara 1× por dia
//     por inspeção — o estado é limpo quando a inspeção conclui (lifecycle:
//     notificado → resolvido), evitando entradas órfãs.
// ============================================================================
const RUN_KEY = 'fims_last_reminder_run';
const SUM_KEY = 'fims_last_summary_date';
const STATE_KEY = 'fims_reminder_state';

const DONE_STATUSES = ['submitted', 'reviewed', 'closed', 'deleted'];

function readState() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch { return {}; }
}
function writeState(state) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch {}
}

export const reminderService = {
  async checkAndRemind(inspections, users, currentUser) {
    if (!inspections || !currentUser) return null;
    const now = Date.now();
    const today = new Date().toISOString().split('T')[0];
    const overdueMs = 48 * 3600000;
    const lastRun = localStorage.getItem(RUN_KEY);
    if (lastRun && (now - parseInt(lastRun)) < 900000) return null; // verifica a cada 15 min
    localStorage.setItem(RUN_KEY, String(now));

    const state = readState();
    let result = null;
    let fired = 0;

    if (currentUser.role === 'inspector') {
      const myInsp = inspections.filter(i => String(i.inspector_id) === String(currentUser.id) && i.type !== 'leave' && i.status !== 'deleted');
      const dueToday = myInsp.filter(i => i.date === today && !DONE_STATUSES.includes(i.status));
      const overdue = myInsp.filter(i => { if (DONE_STATUSES.includes(i.status) || !i.date) return false; return (now - new Date(i.date).getTime()) > overdueMs; });

      // 1× por dia por inspeção (não repete a cada verificação)
      dueToday.forEach(i => {
        const st = state[String(i.id)] = state[String(i.id)] || {};
        if (st.due !== today) { st.due = today; fired++; }
      });
      overdue.forEach(i => {
        const st = state[String(i.id)] = state[String(i.id)] || {};
        if (st.overdue !== today) { st.overdue = today; fired++; }
      });

      if (fired > 0) {
        logService.log(
          currentUser,
          `Lembrete: ${dueToday.length} para hoje, ${overdue.length} em atraso (> 48h) — ${fired} novo(s)`,
          'reminder',
          dueToday.concat(overdue).map(i => i.location_name).filter(Boolean).slice(0, 10).join(', ')
        );
      }
      result = { dueToday: dueToday.length, overdue: overdue.length, fired };
    }

    if (currentUser.role === 'supervisor' || currentUser.role === 'admin' || currentUser.role === 'ceo') {
      const pendingReview = inspections.filter(i => i.status === 'submitted' && i.type !== 'leave');
      let reviewFired = 0;
      pendingReview.forEach(i => {
        const st = state[String(i.id)] = state[String(i.id)] || {};
        if (st.review !== today) { st.review = today; reviewFired++; }
      });
      if (reviewFired > 0) {
        logService.log(
          currentUser,
          `Lembrete: ${pendingReview.length} inspecao(oes) aguardando revisao — ${reviewFired} novo(s)`,
          'reminder',
          pendingReview.map(i => i.location_name).filter(Boolean).slice(0, 10).join(', ')
        );
      }
      fired += reviewFired;
      result = { ...(result || {}), pendingReview: pendingReview.length, fired };
    }

    // ── LIFECYCLE: limpar estado de inspeções concluídas / inexistentes ──
    const validIds = new Set(inspections.map(i => String(i.id)));
    Object.keys(state).forEach(id => {
      if (!validIds.has(id)) { delete state[id]; return; }
      const insp = inspections.find(i => String(i.id) === id);
      if (insp && DONE_STATUSES.includes(insp.status)) delete state[id];
    });
    writeState(state);

    return result;
  },

  async checkDailySummary(inspections, currentUser) {
    if (!inspections || !currentUser) return;
    const today = new Date().toISOString().split('T')[0];
    if (localStorage.getItem(SUM_KEY) === today) return;
    const myInsp = currentUser.role === 'inspector' ? inspections.filter(i => String(i.inspector_id) === String(currentUser.id) && i.type !== 'leave') : inspections.filter(i => i.type !== 'leave');
    const dueToday = myInsp.filter(i => i.date === today && !DONE_STATUSES.includes(i.status));
    const overdue = myInsp.filter(i => { if (DONE_STATUSES.includes(i.status) || !i.date) return false; return (Date.now() - new Date(i.date).getTime()) > 48 * 3600000; });
    if (dueToday.length > 0 || overdue.length > 0) {
      logService.log(currentUser, `Resumo diario: ${dueToday.length} para hoje, ${overdue.length} em atraso`, 'reminder', 'daily_summary');
    }
    localStorage.setItem(SUM_KEY, today);
  }
};
export default reminderService;
