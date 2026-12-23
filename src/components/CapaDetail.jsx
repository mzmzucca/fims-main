// /src/components/CapaDetail.jsx
// ============================================================================
// FASE 5 — Detalhe da CAPA: consolidação de investigação, evidências e
// verificação num único ecrã.
//   • Investigação: problem statement, 5 Whys, causa raiz (+categoria RCA),
//     fishbone (6 categorias), ações imediata/corretiva/preventiva,
//     responsável + prazo da ação.
//   • Evidências: ANTES | DEPOIS lado a lado — OBRIGATÓRIAS para fechar.
//     Após ambas, a CAPA avança para "Verificação Pendente".
//   • Verificação: supervisor/admin fecha — verificador ≠ executor
//     (validado no cliente e por trigger SQL).
//   • Linha do tempo: fims_capa_history (transições + eventos).
// ============================================================================

import { useState, useEffect, useRef } from "react";
import { Icon } from "../lib/icons";
import { ROLES } from "../data/constants";
import {
  capaService,
  CAPA_STATUS,
  CAPA_STATUS_LABELS,
  RCA_CATEGORIES,
} from "../services/capaService";
import { photoStore } from "../lib/photoStore";
import { showToast } from "../lib/toast";

const EVENT_LABELS = {
  created: "CAPA criada",
  status_changed: "Estado alterado",
  investigation_updated: "Investigação atualizada",
  evidence_before_added: "Evidência ANTES registada",
  evidence_after_added: "Evidência DEPOIS registada",
  closed: "Fechada / Verificada",
  cancelled: "Cancelada",
};

const FISHBONE_KEYS = ["metodo", "maquina", "material", "pessoas", "medicao", "ambiente"];
const FISHBONE_LABELS = {
  metodo: "Método",
  maquina: "Máquina / Equipamento",
  material: "Material",
  pessoas: "Mão de obra / Pessoas",
  medicao: "Medição",
  ambiente: "Meio ambiente",
};

const ACTIVE_STATUSES = [
  CAPA_STATUS.OPEN,
  CAPA_STATUS.UNDER_INVESTIGATION,
  CAPA_STATUS.ACTION_REQUIRED,
  CAPA_STATUS.IN_PROGRESS,
  CAPA_STATUS.OVERDUE,
];

export default function CapaDetail({ capa, currentUser, users, isSupervisorOrAbove, onClose, onUpdated }) {
  const [tab, setTab] = useState("investigation"); // investigation | evidence | timeline
  const [form, setForm] = useState(() => ({
    problem_statement: capa.problem_statement || "",
    why_1: capa.why_1 || "",
    why_2: capa.why_2 || "",
    why_3: capa.why_3 || "",
    why_4: capa.why_4 || "",
    why_5: capa.why_5 || "",
    root_cause: capa.root_cause || "",
    root_cause_category: capa.root_cause_category || "",
    immediate_action: capa.immediate_action || "",
    corrective_action: capa.corrective_action || "",
    preventive_action: capa.preventive_action || "",
    action_owner: capa.action_owner || "",
    action_due_at: capa.action_due_at ? String(capa.action_due_at).slice(0, 10) : "",
    fishbone: {
      metodo: capa.fishbone_data?.metodo || "",
      maquina: capa.fishbone_data?.maquina || "",
      material: capa.fishbone_data?.material || "",
      pessoas: capa.fishbone_data?.pessoas || "",
      medicao: capa.fishbone_data?.medicao || "",
      ambiente: capa.fishbone_data?.ambiente || "",
    },
  }));
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [current, setCurrent] = useState(capa);
  const [uploading, setUploading] = useState(null); // 'before' | 'after'
  const [evidenceNotes, setEvidenceNotes] = useState({
    before: capa.before_evidence_note || "",
    after: capa.after_evidence_note || "",
  });
  const [verifyModal, setVerifyModal] = useState(false);
  const [verifyNote, setVerifyNote] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const isExecutor = String(capa.assigned_to) === String(currentUser.id);
  const isAdmin = currentUser.role === ROLES.ADMIN;
  const canEditInvestigation = isExecutor || isSupervisorOrAbove;
  const canSubmitEvidence = isExecutor || isSupervisorOrAbove;
  // FASE 5: verificador ≠ executor
  const canVerify = isSupervisorOrAbove && !isExecutor;
  const hasBefore = !!(current.before_evidence_path || current.before_evidence_note || current.evidence_note || current.evidence_photo_path);
  const hasAfter = !!(current.after_evidence_path || current.after_evidence_note);
  const statusLabel = CAPA_STATUS_LABELS[current.status] || { label: current.status, color: "#888", cls: "badge-pending" };

  const loadHistory = async () => {
    setHistoryLoading(true);
    const res = await capaService.fetchHistory(capa.id);
    if (mountedRef.current) {
      setHistory(res.history || []);
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capa.id]);

  const setField = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const setFishbone = (k, v) => setForm(prev => ({ ...prev, fishbone: { ...prev.fishbone, [k]: v } }));

  const handleSaveInvestigation = async () => {
    setSaving(true);
    const payload = {
      problem_statement: form.problem_statement,
      why_1: form.why_1, why_2: form.why_2, why_3: form.why_3, why_4: form.why_4, why_5: form.why_5,
      root_cause: form.root_cause,
      root_cause_category: form.root_cause_category,
      fishbone_data: form.fishbone,
      immediate_action: form.immediate_action,
      corrective_action: form.corrective_action,
      preventive_action: form.preventive_action,
      action_owner: form.action_owner || null,
      action_owner_name: form.action_owner
        ? (users.find(u => String(u.id) === String(form.action_owner))?.name || null)
        : null,
      action_due_at: form.action_due_at || null,
    };
    const res = await capaService.saveInvestigation(capa.id, payload, currentUser);
    setSaving(false);
    if (res.success) {
      showToast("Investigação guardada.", "success");
      loadHistory();
      onUpdated && onUpdated();
    } else {
      showToast("Erro ao guardar: " + (res.error || ""), "error");
    }
  };

  const handleTransition = async (newStatus) => {
    const res = await capaService.updateStatus(capa.id, newStatus, currentUser);
    if (res.success) {
      showToast("Estado atualizado.", "success");
      setCurrent(prev => ({ ...prev, status: newStatus }));
      loadHistory();
      onUpdated && onUpdated();
    } else {
      showToast("Erro: " + (res.error || ""), "error");
    }
  };

  const handleUploadEvidence = async (kind, file) => {
    if (!file) return;
    setUploading(kind);
    try {
      const { path } = await photoStore.uploadCapaEvidence(capa.id, kind, file);
      const res = await capaService.submitEvidence(capa.id, {
        kind, photoPath: path, note: evidenceNotes[kind] || null,
      }, currentUser);
      if (res.success) {
        showToast(kind === "before" ? "Evidência ANTES registada." : "Evidência DEPOIS registada.", "success");
        setCurrent(prev => ({
          ...prev,
          [`${kind}_evidence_path`]: path,
          ...(kind === "after" && res.status ? { status: res.status } : {}),
        }));
        loadHistory();
        onUpdated && onUpdated();
      } else {
        showToast("Erro: " + (res.error || ""), "error");
      }
    } catch (e) {
      showToast("Falha no upload da foto.", "error");
    }
    if (mountedRef.current) setUploading(null);
  };

  const handleSaveEvidenceNote = async (kind) => {
    const res = await capaService.submitEvidence(capa.id, {
      kind, photoPath: current[`${kind}_evidence_path`] || null, note: evidenceNotes[kind] || null,
    }, currentUser);
    if (res.success) {
      showToast("Nota de evidência registada.", "success");
      setCurrent(prev => ({ ...prev, [`${kind}_evidence_note`]: evidenceNotes[kind] }));
      loadHistory();
      onUpdated && onUpdated();
    } else {
      showToast("Erro: " + (res.error || ""), "error");
    }
  };

  const handleVerify = async () => {
    if (!verifyNote.trim()) {
      showToast("Indique a nota de verificação.", "error");
      return;
    }
    setSaving(true);
    const res = await capaService.closeCapa(capa.id, {
      closureNote: verifyNote,
      verificationNote: verifyNote,
      closedBy: currentUser.id,
      closedByName: currentUser.name,
    });
    setSaving(false);
    setVerifyModal(false);
    if (res.success) {
      showToast("CAPA fechada e verificada.", "success");
      setCurrent(prev => ({ ...prev, status: CAPA_STATUS.CLOSED }));
      loadHistory();
      onUpdated && onUpdated();
    } else {
      showToast(res.error || "Erro ao fechar CAPA.", "error");
    }
  };

  const formatDateTime = (iso) => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("pt-PT", {
        day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
      });
    } catch { return iso; }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 900, width: "100%", maxHeight: "90vh", display: "flex", flexDirection: "column", padding: 0 }}>
        {/* Header */}
        <div style={{ padding: "16px 20px", borderBottom: "1px solid #E5E7EB", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600, color: "#1E2A3A" }}>{current.item_label || "CAPA"}</div>
            <div style={{ fontSize: 12, color: "#6B7280", marginTop: 2 }}>
              {current.location_name || "—"} · {current.section_name || "—"} · Inspetor: {current.assigned_name || "—"}
            </div>
            <div style={{ marginTop: 6, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className={`badge ${statusLabel.cls}`}>{statusLabel.label}</span>
              <span style={{ fontSize: 11, color: "#6B7280" }}>Prazo: {formatDateTime(current.due_at)}</span>
              {new Date(current.due_at) < new Date() && ![CAPA_STATUS.CLOSED, CAPA_STATUS.CANCELLED].includes(current.status) && (
                <span style={{ fontSize: 10, fontWeight: 700, color: "#A32D2D" }}>ATRASADA</span>
              )}
            </div>
          </div>
          <button className="icon-btn" onClick={onClose}><Icon name="x" size={16} /></button>
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", borderBottom: "1px solid #E5E7EB", padding: "0 12px", flexWrap: "wrap" }}>
          {[
            { id: "investigation", label: "🔍 Investigação" },
            { id: "evidence", label: "📸 Evidências (ANTES/DEPOIS)" },
            { id: "timeline", label: "🕓 Linha do tempo" },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: "10px 14px",
                fontSize: 13,
                fontWeight: tab === t.id ? 600 : 400,
                color: tab === t.id ? "#1E2A3A" : "#6B7280",
                background: "none",
                border: "none",
                borderBottom: tab === t.id ? "2px solid #1E2A3A" : "2px solid transparent",
                cursor: "pointer",
              }}
            >
              {t.label}
              {t.id === "evidence" && (!hasBefore || !hasAfter) && (
                <span style={{ color: "#A32D2D", marginLeft: 4 }}>•</span>
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div style={{ padding: 16, overflowY: "auto", flex: 1 }}>
          {/* ─── INVESTIGAÇÃO ─── */}
          {tab === "investigation" && (
            <div>
              {/* Transições de lifecycle */}
              {ACTIVE_STATUSES.includes(current.status) && (
                <div style={{ background: "#F8F7F4", borderRadius: 8, padding: "10px 14px", marginBottom: 14, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ fontSize: 12, color: "#6B7280", fontWeight: 600 }}>Lifecycle:</span>
                  {(current.status === CAPA_STATUS.OPEN || current.status === CAPA_STATUS.OVERDUE) && (isExecutor || isSupervisorOrAbove) && (
                    <button className="btn btn-secondary btn-sm" onClick={() => handleTransition(CAPA_STATUS.UNDER_INVESTIGATION)}>
                      Iniciar investigação
                    </button>
                  )}
                  {current.status === CAPA_STATUS.UNDER_INVESTIGATION && isSupervisorOrAbove && (
                    <button className="btn btn-secondary btn-sm" onClick={() => handleTransition(CAPA_STATUS.ACTION_REQUIRED)}>
                      Marcar ação requerida
                    </button>
                  )}
                  {current.status === CAPA_STATUS.ACTION_REQUIRED && isExecutor && (
                    <button className="btn btn-secondary btn-sm" onClick={() => handleTransition(CAPA_STATUS.IN_PROGRESS)}>
                      Iniciar correção
                    </button>
                  )}
                  {[CAPA_STATUS.UNDER_INVESTIGATION, CAPA_STATUS.ACTION_REQUIRED, CAPA_STATUS.IN_PROGRESS].includes(current.status) && !hasAfter && (
                    <span style={{ fontSize: 11, color: "#6B7280" }}>
                      Após evidências ANTES + DEPOIS → verificação pendente
                    </span>
                  )}
                  {current.status === CAPA_STATUS.PENDING_VERIFICATION && !canVerify && (
                    <span style={{ fontSize: 11, color: "#BA7517", fontWeight: 600 }}>
                      Aguarda verificação por {isExecutor ? "outro utilizador (executor não pode verificar a própria CAPA)" : "supervisão"}
                    </span>
                  )}
                </div>
              )}

              <Field label="Declaração do problema">
                <textarea
                  value={form.problem_statement}
                  onChange={(e) => setField("problem_statement", e.target.value)}
                  disabled={!canEditInvestigation}
                  rows={2}
                  style={textareaStyle}
                  placeholder="O que aconteceu, onde, quando, impacto..."
                />
              </Field>

              <Field label="5 Porquês (análise de causa raiz)">
                {[1, 2, 3, 4, 5].map(n => (
                  <div key={n} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#7C3AED", minWidth: 34 }}>Porquê {n}</span>
                    <input
                      value={form[`why_${n}`]}
                      onChange={(e) => setField(`why_${n}`, e.target.value)}
                      disabled={!canEditInvestigation}
                      style={inputStyle}
                      placeholder={n === 1 ? "Porque é que o problema ocorre?" : "E porque é que isso acontece?"}
                    />
                  </div>
                ))}
              </Field>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Causa raiz (conclusão)">
                  <textarea
                    value={form.root_cause}
                    onChange={(e) => setField("root_cause", e.target.value)}
                    disabled={!canEditInvestigation}
                    rows={3}
                    style={textareaStyle}
                    placeholder="Causa raiz identificada..."
                  />
                </Field>
                <Field label="Categoria da causa raiz (RCA)">
                  <select
                    value={form.root_cause_category}
                    onChange={(e) => setField("root_cause_category", e.target.value)}
                    disabled={!canEditInvestigation}
                    className="form-select"
                  >
                    <option value="">— Selecionar —</option>
                    {RCA_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
              </div>

              <Field label="Fishbone (Ishikawa) — fatores contribuintes">
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
                  {FISHBONE_KEYS.map(k => (
                    <div key={k}>
                      <div style={{ fontSize: 11, color: "#6B7280", marginBottom: 3 }}>{FISHBONE_LABELS[k]}</div>
                      <input
                        value={form.fishbone[k]}
                        onChange={(e) => setFishbone(k, e.target.value)}
                        disabled={!canEditInvestigation}
                        style={inputStyle}
                        placeholder={`${FISHBONE_LABELS[k]}...`}
                      />
                    </div>
                  ))}
                </div>
              </Field>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
                <Field label="Ação imediata">
                  <textarea value={form.immediate_action} onChange={(e) => setField("immediate_action", e.target.value)} disabled={!canEditInvestigation} rows={2} style={textareaStyle} placeholder="Contenção imediata..." />
                </Field>
                <Field label="Ação corretiva">
                  <textarea value={form.corrective_action} onChange={(e) => setField("corrective_action", e.target.value)} disabled={!canEditInvestigation} rows={2} style={textareaStyle} placeholder="Elimina a causa do defeito..." />
                </Field>
                <Field label="Ação preventiva">
                  <textarea value={form.preventive_action} onChange={(e) => setField("preventive_action", e.target.value)} disabled={!canEditInvestigation} rows={2} style={textareaStyle} placeholder="Evita recorrência..." />
                </Field>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <Field label="Responsável pela ação">
                  <select
                    value={form.action_owner}
                    onChange={(e) => setField("action_owner", e.target.value)}
                    disabled={!canEditInvestigation}
                    className="form-select"
                  >
                    <option value="">— Selecionar —</option>
                    {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Field>
                <Field label="Prazo da ação">
                  <input
                    type="date"
                    value={form.action_due_at}
                    onChange={(e) => setField("action_due_at", e.target.value)}
                    disabled={!canEditInvestigation}
                    style={inputStyle}
                  />
                </Field>
              </div>

              {canEditInvestigation && (
                <div style={{ marginTop: 14, display: "flex", justifyContent: "flex-end" }}>
                  <button className="btn btn-primary" onClick={handleSaveInvestigation} disabled={saving}>
                    <Icon name="check" size={13} /> {saving ? "A guardar..." : "Guardar investigação"}
                  </button>
                </div>
              )}

              {/* Verificação */}
              {isSupervisorOrAbove && (
                <div style={{ marginTop: 16, background: hasBefore && hasAfter ? "#F0FDF9" : "#FEF7ED", borderRadius: 8, padding: 14, border: `1px solid ${hasBefore && hasAfter ? "#0F6E5633" : "#EF9F2755"}` }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#1E2A3A", marginBottom: 6 }}>
                    Verificação e fecho
                  </div>
                  <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 8 }}>
                    Evidências: ANTES {hasBefore ? "✓" : "✗"} · DEPOIS {hasAfter ? "✓" : "✗"}
                    {!hasAfter && " — o fecho exige ANTES + DEPOIS (comparação lado a lado)."}
                  </div>
                  {canVerify ? (
                    <button
                      className="btn btn-sm"
                      style={{ background: "#0F6E56", color: "#fff" }}
                      onClick={() => setVerifyModal(true)}
                      disabled={!hasBefore || !hasAfter}
                      title={!hasAfter ? "Adicione a evidência DEPOIS antes de fechar" : ""}
                    >
                      <Icon name="check" size={13} /> Fechar (verificar)
                    </button>
                  ) : (
                    <div style={{ fontSize: 12, color: "#BA7517" }}>
                      {isExecutor
                        ? "O executor da CAPA não pode ser o seu verificador — outro supervisor/admin deve fechar."
                        : "Apenas supervisores/admins podem verificar."}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ─── EVIDÊNCIAS ─── */}
          {tab === "evidence" && (
            <div>
              <div style={{ fontSize: 12, color: "#6B7280", marginBottom: 12 }}>
                Comparação obrigatória ANTES/DEPOIS para o fecho da CAPA. Após ambas registadas, a CAPA passa a <strong>Verificação Pendente</strong>.
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
                {[
                  { kind: "before", title: "ANTES", color: "#A32D2D", path: current.before_evidence_path, note: evidenceNotes.before, at: current.before_evidence_at },
                  { kind: "after", title: "DEPOIS", color: "#0F6E56", path: current.after_evidence_path, note: evidenceNotes.after, at: current.after_evidence_at },
                ].map(ev => {
                  const url = photoStore.urlFromPath(ev.path);
                  const legacyNote = ev.kind === "before" && !ev.path && !ev.note ? (current.evidence_note || current.evidence_photo_path ? current.evidence_note : "") : "";
                  return (
                    <div key={ev.kind} style={{ border: `2px solid ${ev.color}33`, borderRadius: 10, padding: 12, background: "#fff" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: ev.color }}>{ev.title}</span>
                        {ev.at && <span style={{ fontSize: 10, color: "#9CA3AF" }}>{formatDateTime(ev.at)}</span>}
                      </div>
                      {url ? (
                        <img src={url} alt={`Evidência ${ev.title}`} style={{ width: "100%", borderRadius: 8, maxHeight: 200, objectFit: "cover", marginBottom: 8 }} />
                      ) : (
                        <div style={{ background: "#F3F4F6", borderRadius: 8, height: 120, display: "flex", alignItems: "center", justifyContent: "center", color: "#9CA3AF", fontSize: 12, marginBottom: 8 }}>
                          Sem foto
                        </div>
                      )}
                      {legacyNote && (
                        <div style={{ fontSize: 11, color: "#6B7280", fontStyle: "italic", marginBottom: 6 }}>
                          Nota inicial (W3): {legacyNote}
                        </div>
                      )}
                      <textarea
                        value={ev.note}
                        onChange={(e) => setEvidenceNotes(prev => ({ ...prev, [ev.kind]: e.target.value }))}
                        disabled={!canSubmitEvidence}
                        rows={2}
                        style={{ ...textareaStyle, marginBottom: 8 }}
                        placeholder={ev.kind === "before" ? "Estado antes da correção..." : "Correção executada, verificação no local..."}
                      />
                      {canSubmitEvidence && (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer" }}>
                            {uploading === ev.kind ? "A enviar..." : <><Icon name="camera" size={12} /> Foto</>}
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: "none" }}
                              onChange={(e) => { handleUploadEvidence(ev.kind, e.target.files[0]); e.target.value = ""; }}
                            />
                          </label>
                          <button className="btn btn-secondary btn-sm" onClick={() => handleSaveEvidenceNote(ev.kind)}>
                            <Icon name="check" size={12} /> Registar {ev.title}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ─── LINHA DO TEMPO ─── */}
          {tab === "timeline" && (
            <div>
              {historyLoading ? (
                <div style={{ textAlign: "center", padding: 24, color: "#6B7280" }}>
                  <div className="spinner" style={{ margin: "0 auto 10px" }}></div>
                  A carregar histórico...
                </div>
              ) : history.length === 0 ? (
                <div style={{ textAlign: "center", padding: 24, color: "#9CA3AF", fontSize: 13 }}>
                  Sem eventos registados (a tabela de histórico requer a migração W5).
                </div>
              ) : (
                <div style={{ position: "relative", paddingLeft: 20 }}>
                  <div style={{ position: "absolute", left: 6, top: 6, bottom: 6, width: 2, background: "#E5E7EB" }}></div>
                  {history.map(h => {
                    const detail = h.detail || {};
                    const isStatus = h.event === "status_changed";
                    return (
                      <div key={h.id} style={{ position: "relative", paddingBottom: 14 }}>
                        <div style={{
                          position: "absolute", left: -18, top: 4, width: 10, height: 10,
                          borderRadius: "50%",
                          background: isStatus ? "#378ADD" : "#0F6E56",
                          border: "2px solid #fff",
                          boxShadow: "0 0 0 1px #E5E7EB",
                        }}></div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "#1E2A3A" }}>
                          {EVENT_LABELS[h.event] || h.event}
                          {isStatus && detail.from && (
                            <span style={{ fontWeight: 400, color: "#6B7280" }}>
                              {" "}· {CAPA_STATUS_LABELS[detail.from]?.label || detail.from} → {CAPA_STATUS_LABELS[detail.to]?.label || detail.to}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: "#9CA3AF", marginTop: 2 }}>
                          {h.actor_name || "sistema"} · {formatDateTime(h.created_at)}
                          {detail.backfill && " · (histórico migrado)"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal de verificação */}
        {verifyModal && (
          <div className="modal-overlay" onClick={() => setVerifyModal(false)}>
            <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 420 }}>
              <div className="modal-header">
                <div style={{ fontSize: 15, fontWeight: 600 }}>Fechar CAPA (verificação)</div>
                <button className="icon-btn" onClick={() => setVerifyModal(false)}><Icon name="x" size={14} /></button>
              </div>
              <div className="modal-body">
                <div style={{ background: "#F0FDF9", border: "1px solid #0F6E5633", borderRadius: 8, padding: 10, marginBottom: 12, fontSize: 12, color: "#065F46" }}>
                  Evidências ANTES e DEPOIS registadas ✓ · Verificador: <strong>{currentUser.name}</strong>
                  {isExecutor ? "" : " (≠ executor)"}
                </div>
                <textarea
                  value={verifyNote}
                  onChange={(e) => setVerifyNote(e.target.value)}
                  rows={3}
                  style={textareaStyle}
                  placeholder="Nota de verificação: confirmou a correção no local, comparação ANTES/DEPOIS validada..."
                />
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setVerifyModal(false)}>Cancelar</button>
                <button className="btn btn-primary" onClick={handleVerify} disabled={saving}>
                  <Icon name="check" size={13} /> {saving ? "A fechar..." : "Confirmar fecho"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const Field = ({ label, children }) => (
  <div style={{ marginBottom: 14 }}>
    <div style={{ fontSize: 12, fontWeight: 600, color: "#374151", marginBottom: 5 }}>{label}</div>
    {children}
  </div>
);

const inputStyle = {
  width: "100%",
  padding: "8px 10px",
  border: "1px solid #D1D5DB",
  borderRadius: 6,
  fontSize: 13,
  background: "#fff",
};

const textareaStyle = {
  width: "100%",
  padding: "8px 10px",
  border: "1px solid #D1D5DB",
  borderRadius: 6,
  fontSize: 13,
  background: "#fff",
  resize: "vertical",
};
