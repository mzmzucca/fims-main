import { supabase } from '../lib/supabase';
import { logService } from './logService';
import { notificationService } from './notificationService';
import { ROLES } from '../data/constants';

// ============================================================================
// FASE 4 — ESCALONAMENTO COM LIFECYCLE
// O servidor (pg_cron fims_escalate_overdue_defects → fims_escalate_one) já
// escala defeitos vencidos: escreve fims_escalation_log com dedupe único
// (defect_id, stage) e notifica via fims_notify / fims_send_message com
// dedupe_key 'esc:{defect_id}:{stage}'.
// O cliente actua como REDE DE SEGURANÇA quando o cron não corre:
//   • consulta fims_escalation_log — se o servidor escalou este defeito
//     dentro do intervalo configurado, o cliente NÃO duplica;
//   • envia notificações reais pela mesma via (fims_notify) com a MESMA
//     dedupe_key 'esc:{defect_id}:{level}' — o índice único
//     uq_fims_notifications_dedupe garante que servidor e cliente nunca
//     duplicam o mesmo evento (INSERT ... ON CONFLICT DO NOTHING);
//   • mantém o registo em fims_logs (auditoria / Atividade).
// Reconhecimento (lifecycle): acknowledge(defectId, level) suprime
// re-notificações do CLIENTE para esse nível (botão "Reconhecer" na página
// de Notificações). A re-escalada do servidor (24h por stage) continua até
// o defeito ser resolvido — por design.
// FASE 7: os destinatários vêm SEMPRE da lista de utilizadores reais
// (fims_users, passada por App.jsx) — já não há SEED_USERS.
// ============================================================================
export const escalationService = {
  async checkAndEscalate(users = []) {
    const now = Date.now();
    let intervalHours = 48;
    try { const { settingsService } = await import('./settingsService'); const s = await settingsService.get(); if (s?.escalation_interval_hours) intervalHours = s.escalation_interval_hours; } catch (e) {}
    const intervalMs = intervalHours * 3600000;
    let defects = [];
    try { const { data } = await supabase.from('fims_defects').select('*').eq('status', 'open'); defects = data || []; } catch (e) { return; }
    if (!defects.length) return;

    // Destinatários: apenas utilizadores REAIS activos com papel de gestão
    const notifyUsers = (users || []).filter(
      (u) => u.active !== false && [ROLES.ADMIN, ROLES.CEO, ROLES.SUPERVISOR].includes(u.role)
    );

    // FASE 4: última escalação do SERVIDOR por defeito (evita duplicar notificações)
    const serverLast = {};
    try {
      const { data: logs } = await supabase
        .from('fims_escalation_log')
        .select('defect_id, stage, created_at')
        .in('defect_id', defects.map(d => d.id))
        .order('created_at', { ascending: false })
        .limit(500);
      (logs || []).forEach(l => {
        if (!serverLast[l.defect_id] || new Date(l.created_at) > new Date(serverLast[l.defect_id])) {
          serverLast[l.defect_id] = l.created_at;
        }
      });
    } catch (e) { /* tabela pode não existir — segue cliente */ }

    for (const defect of defects) {
      const createdTime = new Date(defect.opened_at || defect.created_at).getTime();
      const elapsed = now - createdTime;
      let level = 0;
      if (elapsed > intervalMs * 3) level = 3;
      else if (elapsed > intervalMs * 2) level = 2;
      else if (elapsed > intervalMs) level = 1;
      if (level === 0) continue;

      // Dedupe servidor/cliente: o servidor já notificou dentro do intervalo → sai
      const lastServer = serverLast[defect.id] ? new Date(serverLast[defect.id]).getTime() : 0;
      if (lastServer && (now - lastServer) < intervalMs) continue;

      const ackKey = `esc_ack_${defect.id}_${level}`;
      if (localStorage.getItem(ackKey)) continue;
      const notifKey = `esc_notified_${defect.id}_${level}`;
      const lastNotified = localStorage.getItem(notifKey);
      if (lastNotified && (now - parseInt(lastNotified)) < intervalMs) continue;
      const messages = {
        1: `ESCALONAMENTO L1: Defeito "${defect.item_label}" em ${defect.location_name} nao resolvido ha ${intervalHours}h.`,
        2: `ESCALONAMENTO L2 (CRITICO): Defeito "${defect.item_label}" em ${defect.location_name} nao resolvido ha ${intervalHours * 2}h. SLA violado.`,
        3: `ESCALONAMENTO L3 (CLIENTE): Defeito "${defect.item_label}" em ${defect.location_name} nao resolvido ha ${intervalHours * 3}h. Gerar alerta para o cliente.`,
      };
      // Notificações REAIS na página de Notificações — dedupe_key atómica
      // (mesmo formato do servidor: 'esc:{defect_id}:{stage}'). O fims_notify
      // RPC faz ON CONFLICT DO NOTHING → nunca duplica com o pg_cron.
      if (notifyUsers.length > 0) {
        await Promise.all(
          notifyUsers.map((u) =>
            notificationService.send(u.id, messages[level], 'defects', null, null, `esc:${defect.id}:${level}`)
          )
        );
      }
      notifyUsers.forEach(u => logService.log({ id: u.id, name: u.name }, messages[level], 'escalation', `Defect: ${defect.id}, Level: ${level}`));
      if (level >= 2 && !defect.escalated) { try { await supabase.from('fims_defects').update({ escalated: true, escalated_at: new Date().toISOString(), escalation_level: level }).eq('id', defect.id); } catch (e) {} }
      localStorage.setItem(notifKey, String(now));
    }
  },
  acknowledge(defectId, level) { localStorage.setItem(`esc_ack_${defectId}_${level}`, 'true'); },
  isAcknowledged(defectId, level) { return !!localStorage.getItem(`esc_ack_${defectId}_${level}`); }
};
export default escalationService;
