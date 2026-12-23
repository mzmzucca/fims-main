// /src/pages/Management.jsx
import { authService } from "../services/authService";
import { dataService } from "../services/dataService";
import { dataStore } from "../lib/dataStore";
import { useState, useRef, useEffect, useMemo } from "react";
import { Icon } from "../lib/icons";
import ScoreRing from "../components/ScoreRing";
import { ROLES, TEMPLATE_SECTIONS } from "../data/constants";
import { scoreLabel } from "../lib/helpers";
import { TemplateImporter } from "./Management/TemplateImporter";
import { loadTemplatesFromStorage, getTemplateByClientName } from "../utils/excelTemplateImporter";
import { SupabaseSync } from "./Management/SupabaseSync";
import settingsService, { NOTIF_EVENTS, EVENT_LABELS } from "../services/settingsService";

// ============================================================
// CONFIGURAÇÃO DE NOTIFICAÇÕES
// Quem recebe o quê, por evento, e por que canal (notificação / mensagem).
// ============================================================
const ROLE_LABELS = {
  supervisor: "Supervisores",
  admin: "Administradores",
  ceo: "CEO",
  inspector: "Inspetores",
};

export function NotificationSettingsCard() {
  const [settings, setSettings] = useState(() => settingsService.get());
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const showFeedback = (ok, msg) => {
    setFeedback({ ok, msg });
    setTimeout(() => setFeedback(null), 4000);
  };

  const toggleEvent = (ev) => {
    setSettings(prev => ({
      ...prev,
      events: { ...prev.events, [ev]: { ...prev.events[ev], enabled: !prev.events[ev].enabled } },
    }));
  };

  const toggleRole = (ev, role) => {
    setSettings(prev => {
      const cur = prev.events[ev].roles || [];
      const next = cur.includes(role) ? cur.filter(r => r !== role) : [...cur, role];
      return { ...prev, events: { ...prev.events, [ev]: { ...prev.events[ev], roles: next } } };
    });
  };

  const toggleChannel = (ev, ch) => {
    setSettings(prev => ({
      ...prev,
      events: {
        ...prev.events,
        [ev]: { ...prev.events[ev], channels: { ...prev.events[ev].channels, [ch]: !prev.events[ev].channels[ch] } },
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    const res = await settingsService.save(settings);
    setSaving(false);
    if (res.ok) showFeedback(true, "Configuração guardada e partilhada com todos os dispositivos.");
    else showFeedback(false, "Guardada localmente, mas não foi possível sincronizar com o Supabase: " + res.error);
  };

  const handleReset = async () => {
    if (!window.confirm("Restaurar a configuração padrão de notificações?")) return;
    const { settings: def } = await settingsService.reset();
    setSettings(def);
    showFeedback(true, "Configuração padrão restaurada.");
  };

  const handleTest = async () => {
    const res = await settingsService.testConnection();
    if (res.ok) showFeedback(true, "Ligação ao Supabase OK — as notificações/mensagens serão distribuídas.");
    else showFeedback(false, "PROBLEMA DETETADO: " + res.error + " — execute o script supabase_fix.sql no SQL Editor do Supabase.");
  };

  const eventOrder = Object.values(NOTIF_EVENTS);

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ fontSize: 15, marginBottom: 6, color: "#1E2A3A", display: 'flex', alignItems: 'center', gap: 8 }}>
        <span>🔔 Configuração de Notificações</span>
      </h3>
      <p style={{ fontSize: 13, color: "#666", marginBottom: 14 }}>
        Define quem recebe cada alerta e por que canal (campainha 🔔 e/ou mensagem no chat 💬).
        Ex.: assim que uma inspeção termina, os supervisores recebem a notificação e a mensagem.
      </p>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 640 }}>
          <thead>
            <tr style={{ borderBottom: "2px solid #E5E7EB", textAlign: "left" }}>
              <th style={{ padding: "8px 6px" }}>Evento</th>
              <th style={{ padding: "8px 6px", width: 90, textAlign: "center" }}>Ativo</th>
              <th style={{ padding: "8px 6px" }}>Destinatários</th>
              <th style={{ padding: "8px 6px", width: 150, textAlign: "center" }}>Canais</th>
            </tr>
          </thead>
          <tbody>
            {eventOrder.map(ev => {
              const cfg = settings.events[ev] || { enabled: false, roles: [], channels: {} };
              return (
                <tr key={ev} style={{ borderBottom: "1px solid #F3F4F6" }}>
                  <td style={{ padding: "8px 6px", fontWeight: 500 }}>{EVENT_LABELS[ev] || ev}</td>
                  <td style={{ padding: "8px 6px", textAlign: "center" }}>
                    <input type="checkbox" checked={cfg.enabled} onChange={() => toggleEvent(ev)} style={{ width: 16, height: 16, cursor: "pointer" }} />
                  </td>
                  <td style={{ padding: "8px 6px" }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {Object.keys(ROLE_LABELS).map(role => (
                        <button
                          key={role}
                          className={"btn btn-sm " + (cfg.roles?.includes(role) ? "btn-primary" : "btn-secondary")}
                          style={{ padding: "3px 10px", fontSize: 11 }}
                          onClick={() => toggleRole(ev, role)}
                        >
                          {ROLE_LABELS[role]}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td style={{ padding: "8px 6px", textAlign: "center" }}>
                    <label style={{ marginRight: 12, cursor: "pointer", whiteSpace: "nowrap" }}>
                      <input type="checkbox" checked={cfg.channels?.notification !== false} onChange={() => toggleChannel(ev, "notification")} style={{ marginRight: 4, cursor: "pointer" }} />
                      🔔 Notificação
                    </label>
                    <label style={{ cursor: "pointer", whiteSpace: "nowrap" }}>
                      <input type="checkbox" checked={cfg.channels?.message === true} onChange={() => toggleChannel(ev, "message")} style={{ marginRight: 4, cursor: "pointer" }} />
                      💬 Mensagem
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {feedback && (
        <div style={{
          marginTop: 12, padding: 10, borderRadius: 6, fontSize: 13,
          background: feedback.ok ? "#ECFDF5" : "#FEF2F2",
          color: feedback.ok ? "#065F46" : "#991B1B",
        }}>
          {feedback.ok ? "✅ " : "❌ "}{feedback.msg}
        </div>
      )}

      <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
          {saving ? "⏳ A guardar…" : "💾 Guardar Configuração"}
        </button>
        <button className="btn btn-secondary" onClick={handleTest}>🔌 Testar Ligação</button>
        <button className="btn btn-secondary" onClick={handleReset}>↩️ Restaurar Padrão</button>
      </div>
    </div>
  );
}

// ============================================================
// USERS PAGE
// ============================================================
export function UsersPage({ users, setUsers }) {
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: ROLES.INSPECTOR });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    loadUsersFromSupabase();
  }, []);

  const loadUsersFromSupabase = async () => {
    try {
      const result = await authService.fetchAllUsers();
      if (result.success && result.users.length > 0) {
        setUsers(result.users);
        localStorage.setItem('fims_users', JSON.stringify(result.users));
      }
    } catch (err) {
      console.error('Erro ao carregar usuários:', err);
    }
  };

  const save = async () => {
    if (!form.name || !form.email || !form.password) {
      setError('Preencha todos os campos');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const result = await authService.createUser(form);
      
      if (result.success) {
        const { users: updatedUsers } = await authService.fetchAllUsers();
        setUsers(updatedUsers);
        localStorage.setItem('fims_users', JSON.stringify(updatedUsers));
        setShowModal(false);
        setForm({ name: "", email: "", password: "", role: ROLES.INSPECTOR });
      } else {
        setError(result.error || 'Erro ao criar usuário');
      }
    } catch (err) {
      setError('Erro ao criar usuário. Tente novamente.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const toggleUserStatus = async (userId, currentStatus) => {
    try {
      const result = await authService.toggleUserStatus(userId, !currentStatus);
      if (result.success) {
        const { users: updatedUsers } = await authService.fetchAllUsers();
        setUsers(updatedUsers);
        localStorage.setItem('fims_users', JSON.stringify(updatedUsers));
      }
    } catch (err) {
      alert('Erro ao alterar status');
    }
  };

  const deleteUser = async (userId) => {
    if (!window.confirm('Tem certeza que deseja remover este usuário?')) return;
    
    try {
      const result = await authService.deleteUser(userId);
      if (result.success) {
        const { users: updatedUsers } = await authService.fetchAllUsers();
        setUsers(updatedUsers);
        localStorage.setItem('fims_users', JSON.stringify(updatedUsers));
      }
    } catch (err) {
      alert('Erro ao remover usuário');
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-title">Gestão de Utilizadores</div>
          <div className="page-sub">{users.length} utilizadores</div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setShowModal(true)}>
          <Icon name="plus" size={13} />Novo Utilizador
        </button>
      </div>
      
      {error && (
        <div style={{ 
          background: '#FEF2F2', 
          padding: '10px 16px', 
          borderRadius: '8px',
          color: '#991B1B',
          marginBottom: '16px',
          border: '1px solid #FCA5A5'
        }}>
          ⚠️ {error}
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nome</th>
              <th>Email</th>
              <th>Perfil</th>
              <th>Estado</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            {users.map(u => (
              <tr key={u.id}>
                <td>
                  <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                    <div className="user-avatar-sm">{u.avatar || u.name?.substring(0,2).toUpperCase()}</div>
                    <span style={{ fontWeight: 500 }}>{u.name}</span>
                  </div>
                </td>
                <td style={{ color: "#888" }}>{u.email}</td>
                <td><span className="badge badge-progress">{u.role}</span></td>
                <td>
                  <span className={`badge ${u.active !== false ? "badge-ok" : "badge-closed"}`}>
                    {u.active !== false ? "Ativo" : "Inativo"}
                  </span>
                </td>
                <td>
                  <button 
                    className="btn btn-sm btn-secondary" 
                    onClick={() => toggleUserStatus(u.id, u.active !== false)}
                  >
                    {u.active !== false ? "Desativar" : "Ativar"}
                  </button>
                  <button 
                    className="btn btn-sm btn-danger" 
                    onClick={() => deleteUser(u.id)}
                    style={{ marginLeft: '4px' }}
                  >
                    Remover
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ fontSize: 15, fontWeight: 500 }}>Novo Utilizador</div>
              <button className="icon-btn" onClick={() => setShowModal(false)}>
                <Icon name="x" size={14} />
              </button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">Nome completo</label>
                <input 
                  className="form-input" 
                  value={form.name} 
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))} 
                />
              </div>
              <div className="form-group">
                <label className="form-label">Email</label>
                <input 
                  className="form-input" 
                  type="email" 
                  value={form.email} 
                  onChange={e => setForm(f => ({ ...f, email: e.target.value }))} 
                />
              </div>
              <div className="form-group">
                <label className="form-label">Senha</label>
                <input 
                  className="form-input" 
                  type="password" 
                  value={form.password} 
                  onChange={e => setForm(f => ({ ...f, password: e.target.value }))} 
                  placeholder="Mínimo 6 caracteres"
                />
              </div>
              <div className="form-group">
                <label className="form-label">Perfil</label>
                <select 
                  className="form-select" 
                  value={form.role} 
                  onChange={e => setForm(f => ({ ...f, role: e.target.value }))}
                >
                  <option value={ROLES.INSPECTOR}>Inspetor</option>
                  <option value={ROLES.SUPERVISOR}>Supervisor</option>
                  <option value={ROLES.CEO}>CEO</option>
                  <option value={ROLES.ADMIN}>Administrador</option>
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancelar</button>
              <button className="btn btn-primary" onClick={save} disabled={loading}>
                {loading ? 'Criando...' : 'Criar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// LOCATIONS PAGE
// ============================================================
// ============================================================
// CLIENTES / LOCALIZAÇÕES — gestão completa (W4, spec §3)
// CRUD persistido no Supabase + eliminação suave (soft delete) para
// clientes com histórico + operações em massa + busca e filtros.
// ============================================================
export function LocationsPage({ locations, setLocations, users, inspections, currentUser }) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all"); // all | active | inactive | removed
  const [supervisorFilter, setSupervisorFilter] = useState("all");
  const [selected, setSelected] = useState(new Set());
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: "", address: "", supervisor_id: "" });
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyIds, setBusyIds] = useState(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(null), 4500);
    return () => clearTimeout(t);
  }, [feedback]);

  // ── Normalização + contagens ───────────────────────────
  const all = useMemo(() => (locations || []).map(loc => ({
    ...loc,
    removed: !!loc.deleted_at,
    active: !loc.deleted_at && loc.is_active !== false,
  })), [locations]);
  const activeCount = all.filter(l => l.active).length;
  const inactiveCount = all.filter(l => !l.active && !l.removed).length;
  const removedCount = all.filter(l => l.removed).length;

  const inspByLoc = useMemo(() => {
    const m = new Map();
    for (const i of inspections || []) {
      const k = String(i.location_id ?? "");
      if (!k || k === "null" || k === "undefined") continue;
      m.set(k, (m.get(k) || 0) + 1);
    }
    return m;
  }, [inspections]);
  const scoredByLoc = useMemo(() => {
    const m = new Map();
    for (const i of inspections || []) {
      if (i.score_pct == null) continue;
      const k = String(i.location_id ?? "");
      if (!k || k === "null" || k === "undefined") continue;
      const cur = m.get(k) || { sum: 0, n: 0 };
      cur.sum += i.score_pct; cur.n += 1;
      m.set(k, cur);
    }
    return m;
  }, [inspections]);

  const supervisors = useMemo(() =>
    (users || []).filter(u => u.role === ROLES.SUPERVISOR || u.role === ROLES.ADMIN)
  , [users]);

  const supervisorNameOf = (loc) => {
    const sid = loc.supervisor_id != null ? String(loc.supervisor_id) : null;
    if (!sid) return null;
    const u = (users || []).find(u =>
      String(u.id) === sid ||
      String(u.dbId ?? "") === sid ||
      (u.dbId != null && "usr_" + u.dbId === sid));
    return u ? u.name : null;
  };

  const locBelongsToSupervisor = (loc, sid) => {
    const raw = loc.supervisor_id != null ? String(loc.supervisor_id) : null;
    if (!raw) return false;
    if (raw === sid) return true;
    const u = (users || []).find(x => String(x.id) === sid);
    return !!u && u.dbId != null && (raw === String(u.dbId) || raw === "usr_" + u.dbId);
  };

  // ── Filtros ────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all
      .filter(l => {
        if (statusFilter === "active" && !l.active) return false;
        if (statusFilter === "inactive" && (l.removed || l.active)) return false;
        if (statusFilter === "removed" && !l.removed) return false;
        if (statusFilter === "all" && l.removed) return false;
        if (supervisorFilter !== "all" && !locBelongsToSupervisor(l, supervisorFilter)) return false;
        if (q) {
          const hay = `${l.name || ""} ${l.address || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = l => (l.removed ? 2 : l.active ? 0 : 1);
        const r = rank(a) - rank(b);
        return r !== 0 ? r : String(a.name || "").localeCompare(String(b.name || ""));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, search, statusFilter, supervisorFilter, users]);

  const allVisibleIds = filtered.map(l => String(l.id));
  const allSelected = allVisibleIds.length > 0 && allVisibleIds.every(id => selected.has(id));

  const toggleSelectAll = () => setSelected(prev => {
    const n = new Set(prev);
    if (allVisibleIds.every(id => n.has(id))) allVisibleIds.forEach(id => n.delete(id));
    else allVisibleIds.forEach(id => n.add(id));
    return n;
  });
  const toggleSelect = (id) => setSelected(prev => {
    const n = new Set(prev);
    if (n.has(String(id))) n.delete(String(id)); else n.add(String(id));
    return n;
  });

  // ── Actualização do estado local (Supabase é a fonte de verdade) ──
  const applyLocation = (loc) => loc && setLocations(prev => {
    const i = prev.findIndex(l => String(l.id) === String(loc.id));
    if (i === -1) return [...prev, loc];
    const next = [...prev]; next[i] = loc; return next;
  });
  const applyLocations = (list = []) => setLocations(prev => {
    const map = new Map(prev.map(l => [String(l.id), l]));
    for (const loc of list) if (loc) map.set(String(loc.id), loc);
    return Array.from(map.values());
  });
  const removeLocationLocal = (id) => setLocations(prev => prev.filter(l => String(l.id) !== String(id)));

  const withBusy = async (id, fn) => {
    const key = String(id);
    setBusyIds(prev => new Set(prev).add(key));
    try { return await fn(); }
    finally {
      setBusyIds(prev => { const n = new Set(prev); n.delete(key); return n; });
    }
  };

  // ── Operações CRUD ────────────────────────────────────
  const openCreate = () => {
    setForm({ name: "", address: "", supervisor_id: "" });
    setEditing(null); setFormError(null); setShowModal(true);
  };
  const openEdit = (loc) => {
    setForm({
      name: loc.name || "",
      address: loc.address || "",
      supervisor_id: loc.supervisor_id != null ? String(loc.supervisor_id) : "",
    });
    setEditing(loc); setFormError(null); setShowModal(true);
  };

  const handleCreate = async () => {
    const name = form.name.trim();
    if (!name) { setFormError("O nome do cliente é obrigatório."); return; }
    setSaving(true); setFormError(null);
    const r = await dataService.createLocation(
      { name, address: form.address.trim(), supervisor_id: form.supervisor_id || null },
      currentUser
    );
    setSaving(false);
    if (!r.success) { setFormError(r.error || "Não foi possível guardar. Verifique a ligação e tente novamente."); return; }
    applyLocation(r.location);
    setShowModal(false);
    setFeedback({ type: "ok", text: `Cliente "${name}" criado.` });
  };

  const handleUpdate = async () => {
    const name = form.name.trim();
    if (!name) { setFormError("O nome do cliente é obrigatório."); return; }
    if (!editing) return;
    setSaving(true); setFormError(null);
    const r = await dataService.updateLocation(
      editing.id,
      { name, address: form.address.trim(), supervisor_id: form.supervisor_id || null },
      currentUser
    );
    setSaving(false);
    if (!r.success) { setFormError(r.error || "Não foi possível guardar. Verifique a ligação e tente novamente."); return; }
    applyLocation(r.location);
    setShowModal(false); setEditing(null);
    setFeedback({ type: "ok", text: `Cliente "${name}" actualizado.` });
  };

  const handleToggleActive = (loc) => withBusy(loc.id, async () => {
    const target = loc.is_active === false; // inverte o estado actual
    const r = await dataService.updateLocation(loc.id, { is_active: target }, currentUser);
    if (r.success) applyLocation(r.location);
    else setFeedback({ type: "error", text: r.error || "Falha ao actualizar o cliente." });
  });

  // Eliminação: com histórico → soft delete (histórico intacto);
  // sem histórico → eliminação permanente permitida.
  const handleDelete = (loc) => withBusy(loc.id, async () => {
    const count = inspByLoc.get(String(loc.id)) || 0;
    if (count > 0) {
      const msg = `"${loc.name}" tem ${count} inspeções no histórico.\n\nO cliente será removido da lista activa (eliminação suave) — todo o histórico de inspeções e relatórios fica intacto.\n\nContinuar?`;
      if (!window.confirm(msg)) return;
      const r = await dataService.softDeleteLocation(loc.id, currentUser);
      if (r.success) { applyLocation(r.location); setFeedback({ type: "ok", text: `"${loc.name}" removido (histórico preservado).` }); }
      else setFeedback({ type: "error", text: r.error || "Falha ao remover o cliente." });
    } else {
      if (!window.confirm(`"${loc.name}" não tem inspeções associadas.\n\nEliminar permanentemente o cliente? Esta acção não pode ser desfeita.`)) return;
      const r = await dataService.hardDeleteLocation(loc.id);
      if (r.success) { removeLocationLocal(loc.id); setFeedback({ type: "ok", text: `"${loc.name}" eliminado permanentemente.` }); }
      else setFeedback({ type: "error", text: r.error || "Falha ao eliminar o cliente." });
    }
  });

  const handleRestore = (loc) => withBusy(loc.id, async () => {
    const r = await dataService.restoreLocation(loc.id);
    if (r.success) { applyLocation(r.location); setFeedback({ type: "ok", text: `"${loc.name}" restaurado e activo.` }); }
    else setFeedback({ type: "error", text: r.error || "Falha ao restaurar o cliente." });
  });

  const handlePermanentDelete = (loc) => withBusy(loc.id, async () => {
    const count = inspByLoc.get(String(loc.id)) || 0;
    if (count > 0) {
      setFeedback({ type: "error", text: `Cliente com ${count} inspeções não pode ser eliminado permanentemente.` });
      return;
    }
    if (!window.confirm(`Eliminar "${loc.name}" permanentemente? Não pode ser desfeito.`)) return;
    const r = await dataService.hardDeleteLocation(loc.id);
    if (r.success) { removeLocationLocal(loc.id); setFeedback({ type: "ok", text: `"${loc.name}" eliminado permanentemente.` }); }
    else setFeedback({ type: "error", text: r.error || "Falha ao eliminar o cliente." });
  });

  // ── Operações em massa ─────────────────────────────────
  const handleBulkActivate = async (active) => {
    const ids = Array.from(selected);
    if (!ids.length || bulkBusy) return;
    setBulkBusy(true);
    const r = await dataService.bulkSetLocationsActive(ids, active);
    setBulkBusy(false);
    if (r.success) {
      applyLocations(r.locations); setSelected(new Set());
      setFeedback({ type: "ok", text: `${ids.length} cliente(s) ${active ? "activados" : "desactivados"}.` });
    } else setFeedback({ type: "error", text: r.error || "Falha na operação." });
  };

  const handleBulkRemove = async () => {
    const ids = Array.from(selected);
    if (!ids.length || bulkBusy) return;
    if (!window.confirm(`Remover ${ids.length} cliente(s) seleccionado(s)?\n\nClientes com inspeções ficam apenas removidos da lista activa — o histórico mantém-se intacto.`)) return;
    setBulkBusy(true);
    const r = await dataService.bulkSoftDeleteLocations(ids, currentUser);
    setBulkBusy(false);
    if (r.success) {
      applyLocations(r.locations); setSelected(new Set());
      setFeedback({ type: "ok", text: `${ids.length} cliente(s) removidos (histórico preservado).` });
    } else setFeedback({ type: "error", text: r.error || "Falha ao remover os clientes." });
  };

  // ── Render ─────────────────────────────────────────────
  const showSelectColumn = statusFilter !== "removed";

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-title">Clientes / Localizações</div>
          <div className="page-sub">{activeCount} activos · {inactiveCount} inactivos · {removedCount} removidos</div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={openCreate}><Icon name="plus" size={13} />Novo Cliente</button>
      </div>

      {feedback && (
        <div style={{
          marginBottom: 12, padding: "10px 14px", borderRadius: 8, fontSize: 13, fontWeight: 500,
          background: feedback.type === "ok" ? "#EAF3DE" : "#FCEBEB",
          color: feedback.type === "ok" ? "#3B6D11" : "#A32D2D",
        }}>{feedback.text}</div>
      )}

      <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 12 }}>
        <div style={{ position: "relative", flex: "1 1 220px", minWidth: 180 }}>
          <input
            className="form-input"
            style={{ paddingLeft: 34 }}
            placeholder="Buscar por nome ou endereço..."
            value={search}
            onChange={e => { setSearch(e.target.value); setSelected(new Set()); }}
          />
          <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#888", display: "inline-flex" }}>
            <Icon name="search" size={15} />
          </span>
        </div>
        <select className="form-select" style={{ width: "auto" }} value={statusFilter}
          onChange={e => { setStatusFilter(e.target.value); setSelected(new Set()); }}>
          <option value="all">Activos + Inactivos</option>
          <option value="active">Activos</option>
          <option value="inactive">Inactivos</option>
          <option value="removed">Removidos</option>
        </select>
        <select className="form-select" style={{ width: "auto" }} value={supervisorFilter}
          onChange={e => { setSupervisorFilter(e.target.value); setSelected(new Set()); }}>
          <option value="all">Todos os supervisores</option>
          {supervisors.map(u => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
        </select>
      </div>

      {showSelectColumn && selected.size > 0 && (
        <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12, background: "#F1EFE8" }}>
          <div style={{ fontSize: 13, fontWeight: 500, marginRight: 4 }}>{selected.size} seleccionado(s)</div>
          <button className="btn btn-secondary btn-sm" disabled={bulkBusy} onClick={() => handleBulkActivate(true)}><Icon name="check" size={13} />Activar</button>
          <button className="btn btn-secondary btn-sm" disabled={bulkBusy} onClick={() => handleBulkActivate(false)}><Icon name="x" size={13} />Desactivar</button>
          <button className="btn btn-danger btn-sm" disabled={bulkBusy} onClick={handleBulkRemove}><Icon name="trash" size={13} />Remover</button>
          <button className="btn btn-secondary btn-sm" disabled={bulkBusy} onClick={() => setSelected(new Set())}>Limpar</button>
        </div>
      )}

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {showSelectColumn && (
                  <th style={{ width: 36, textAlign: "center" }}>
                    <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Seleccionar todos os clientes" />
                  </th>
                )}
                <th>Cliente</th>
                <th>Endereço</th>
                <th>Supervisor</th>
                <th style={{ textAlign: "center" }}>Inspeções</th>
                <th style={{ textAlign: "center" }}>Score</th>
                <th>Estado</th>
                <th style={{ textAlign: "right" }}>Acções</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(loc => {
                const count = inspByLoc.get(String(loc.id)) || 0;
                const sc = scoredByLoc.get(String(loc.id));
                const avg = sc && sc.n ? Math.round(sc.sum / sc.n) : null;
                const supName = supervisorNameOf(loc);
                const busy = busyIds.has(String(loc.id));
                return (
                  <tr key={loc.id}>
                    {showSelectColumn && (
                      <td style={{ textAlign: "center" }}>
                        <input
                          type="checkbox"
                          checked={selected.has(String(loc.id))}
                          onChange={() => toggleSelect(loc.id)}
                          aria-label={`Seleccionar ${loc.name}`}
                        />
                      </td>
                    )}
                    <td>
                      <div style={{ fontWeight: 500, display: "flex", alignItems: "center", gap: 6 }}>
                        <span>{loc.name}</span>
                        {loc.source === "seed" && (
                          <span className="badge badge-reviewed" title="Cliente da lista oficial (Excel). Edições feitas aqui ficam protegidas contra futuras sincronizações.">Oficial</span>
                        )}
                      </div>
                      {loc.removed && (
                        <div style={{ fontSize: 11, color: "#A32D2D", marginTop: 2 }}>
                          Removido{loc.deleted_by_name ? ` por ${loc.deleted_by_name}` : ""}{loc.deleted_at ? ` · ${new Date(loc.deleted_at).toLocaleDateString("pt-PT")}` : ""}
                        </div>
                      )}
                    </td>
                    <td style={{ color: "#666" }}>{loc.address || "—"}</td>
                    <td style={{ color: "#666" }}>{supName || "—"}</td>
                    <td style={{ textAlign: "center" }}>{count}</td>
                    <td style={{ textAlign: "center" }}><ScoreRing pct={avg} size={32} /></td>
                    <td>
                      {loc.removed ? <span className="badge badge-critical">Removido</span>
                        : loc.active ? <span className="badge badge-ok">Activo</span>
                        : <span className="badge badge-reviewed">Inactivo</span>}
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {loc.removed ? (
                        <>
                          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => handleRestore(loc)}>Restaurar</button>{" "}
                          <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => handlePermanentDelete(loc)}>Eliminar</button>
                        </>
                      ) : (
                        <>
                          <button className="icon-btn" title="Editar cliente" disabled={busy} onClick={() => openEdit(loc)}><Icon name="edit" size={14} /></button>{" "}
                          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => handleToggleActive(loc)}>{loc.active ? "Desativar" : "Ativar"}</button>{" "}
                          <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => handleDelete(loc)}><Icon name="trash" size={12} />Remover</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={showSelectColumn ? 8 : 7} style={{ textAlign: "center", padding: "28px 0", color: "#888" }}>
                    Nenhum cliente encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="modal-overlay" onClick={() => { if (!saving) { setShowModal(false); setEditing(null); } }}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ fontSize: 15, fontWeight: 500 }}>{editing ? "Editar Cliente" : "Novo Cliente"}</div>
              <button className="icon-btn" onClick={() => { setShowModal(false); setEditing(null); }} disabled={saving}><Icon name="x" size={14} /></button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">Nome do Cliente *</label>
                <input className="form-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Ex.: Baker Hughes" />
              </div>
              <div className="form-group">
                <label className="form-label">Endereço</label>
                <input className="form-input" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} placeholder="Ex.: Maputo, Moçambique" />
              </div>
              <div className="form-group">
                <label className="form-label">Supervisor Responsável</label>
                <select className="form-select" value={form.supervisor_id} onChange={e => setForm(f => ({ ...f, supervisor_id: e.target.value }))}>
                  <option value="">— Sem supervisor atribuído —</option>
                  {supervisors.map(u => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
                </select>
              </div>
              {formError && <div style={{ fontSize: 12, color: "#A32D2D", marginBottom: 8 }}>{formError}</div>}
              <div style={{ fontSize: 11, color: "#888" }}>
                {editing
                  ? "As alterações são guardadas no Supabase e propagam em tempo real aos outros dispositivos."
                  : "O cliente é criado no Supabase e fica imediatamente disponível para novas inspeções."}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => { setShowModal(false); setEditing(null); }} disabled={saving}>Cancelar</button>
              <button className="btn btn-primary" onClick={editing ? handleUpdate : handleCreate} disabled={saving}>
                {saving ? "A guardar..." : editing ? "Guardar" : "Criar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// REPORTS PAGE
// ============================================================
export function ReportsPage({ inspections, locations }) {
  const [filterLoc, setFilterLoc] = useState("all");
  let filtered = inspections.filter(i => i.score_pct !== null);
  if (filterLoc !== "all") filtered = filtered.filter(i => String(i.location_id) === String(filterLoc));
  const avgScore = filtered.length ? Math.round(filtered.reduce((s, i) => s + i.score_pct, 0) / filtered.length) : 0;

  return (
    <div>
      <div className="page-header"><div><div className="page-title">Relatórios e Analytics</div><div className="page-sub">{filtered.length} inspeções</div></div></div>
      <div className="metric-grid">
        <div className="metric-card"><div className="metric-label">Score Médio</div><div className="metric-value" style={{ color: scoreLabel(avgScore).color }}>{avgScore}%</div></div>
        <div className="metric-card"><div className="metric-label">Total Inspeções</div><div className="metric-value">{filtered.length}</div></div>
        <div className="metric-card"><div className="metric-label">Críticas</div><div className="metric-value" style={{ color: "#A32D2D" }}>{filtered.filter(i => i.alert_level === "critical").length}</div></div>
      </div>
      <div className="card">
        <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 12 }}>Performance por Localização</div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Localização</th><th>Nº Inspeções</th><th>Score Médio</th></tr></thead>
            <tbody>
              {locations.map(loc => {
                const li = filtered.filter(i => String(i.location_id) === String(loc.id));
                if (!li.length) return null;
                const avg = Math.round(li.reduce((s, i) => s + i.score_pct, 0) / li.length);
                return <tr key={loc.id}><td style={{ fontWeight: 500 }}>{loc.name}</td><td>{li.length}</td><td><ScoreRing pct={avg} size={36} /></td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// TEMPLATES PAGE
// ============================================================
export function TemplatesPage() {
  const [showImporter, setShowImporter] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [stats, setStats] = useState({ total: 0, totalItems: 0, totalSections: 0 });

  useEffect(() => {
    loadTemplates();
  }, []);

  const loadTemplates = () => {
    const { clients } = loadTemplatesFromStorage();
    setTemplates(clients);
    const { templates: allTemplates } = loadTemplatesFromStorage();
    const totalItems = Object.values(allTemplates).reduce((sum, t) => sum + (t.totalItems || 0), 0);
    const totalSections = Object.values(allTemplates).reduce((sum, t) => sum + (t.sections || []).length, 0);
    setStats({ total: clients.length, totalItems, totalSections });
  };

  const handleImportComplete = (count) => {
    loadTemplates();
    setShowImporter(false);
    if (count > 0) alert(`✅ ${count} templates importados com sucesso!`);
  };

  const handleSyncComplete = (result) => {
    console.log('Sincronização concluída:', result);
    loadTemplates();
    if (result?.results?.success) {
      alert(`✅ Sincronização concluída! ${result.results.success.length} templates enviados.`);
    } else if (result?.total) {
      alert(`✅ ${result.total} templates sincronizados do Supabase.`);
    }
  };

  const handleViewTemplate = (clientId) => {
    const { templates: allTemplates } = loadTemplatesFromStorage();
    const template = allTemplates[clientId];
    if (template) setSelectedTemplate(template);
  };

  const handleDeleteTemplate = (clientId) => {
    if (!window.confirm('Tem certeza que deseja remover este template?')) return;
    const { templates: allTemplates } = loadTemplatesFromStorage();
    delete allTemplates[clientId];
    localStorage.setItem('fims_templates', JSON.stringify(allTemplates));
    const clients = Object.keys(allTemplates).map(key => ({
      id: allTemplates[key].clientId,
      name: allTemplates[key].clientName,
      sections: allTemplates[key].sections.length,
      items: allTemplates[key].totalItems,
      lastUpdated: allTemplates[key].lastUpdated
    }));
    localStorage.setItem('fims_template_clients', JSON.stringify(clients));
    loadTemplates();
  };

  const filteredTemplates = templates.filter(t => t.name.toLowerCase().includes(searchTerm.toLowerCase()));

  return (
    <div className="templates-page">
      <div className="page-header">
        <div>
          <div className="page-title">📋 Templates de Inspeção</div>
          <div className="page-sub">{stats.total} clientes • {stats.totalSections} secções • {stats.totalItems} itens</div>
        </div>
        <div className="header-actions">
          <input type="text" placeholder="Buscar cliente..." value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="search-input" />
          <button className="btn btn-secondary btn-sm" onClick={() => setShowSync(!showSync)}>
            <Icon name="cloud" size={13} />{showSync ? 'Fechar Sincronização' : '☁️ Sincronizar'}
          </button>
          <button className="btn btn-primary btn-sm" onClick={() => setShowImporter(!showImporter)}>
            <Icon name="upload" size={13} />{showImporter ? 'Fechar' : 'Importar Excel'}
          </button>
        </div>
      </div>

      {showImporter && <TemplateImporter onImportComplete={handleImportComplete} />}
      {showSync && <SupabaseSync onSyncComplete={handleSyncComplete} />}

      {selectedTemplate && (
        <div className="modal-overlay" onClick={() => setSelectedTemplate(null)}>
          <div className="modal template-detail-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ fontSize: 16, fontWeight: 600 }}>{selectedTemplate.clientName}</div>
              <button className="icon-btn" onClick={() => setSelectedTemplate(null)}><Icon name="x" size={16} /></button>
            </div>
            <div className="modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
              <div style={{ display: 'flex', gap: 16, marginBottom: 16, flexWrap: 'wrap' }}>
                <span className="badge badge-ok">Versão: {selectedTemplate.version}</span>
                <span className="badge badge-progress">Atualizado: {new Date(selectedTemplate.lastUpdated).toLocaleDateString('pt-PT')}</span>
                <span className="badge">{selectedTemplate.totalItems} itens</span>
              </div>
              {selectedTemplate.sections.map((section, idx) => (
                <div key={section.id} style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: '#1E2A3A', padding: '8px 0', borderBottom: '1px solid #E5E7EB', marginBottom: 8, display: 'flex', justifyContent: 'space-between' }}>
                    <span>{section.title}</span>
                    <span style={{ fontSize: 12, color: '#888', fontWeight: 400 }}>{section.items.length} itens</span>
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 20 }}>
                    {section.items.map(item => (
                      <li key={item.id} style={{ fontSize: 13, color: '#4B5563', padding: '4px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>{item.label}</span>
                        {item.weight > 1 && <span style={{ fontSize: 11, color: '#888', background: '#F3F4F6', padding: '1px 10px', borderRadius: 10 }}>Peso: {item.weight}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setSelectedTemplate(null)}>Fechar</button>
              <button className="btn btn-danger" onClick={() => { handleDeleteTemplate(selectedTemplate.clientId); setSelectedTemplate(null); }}>
                <Icon name="trash" size={14} /> Remover
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="templates-grid">
        {filteredTemplates.map(template => (
          <div key={template.id} className="template-card">
            <div className="template-card-header">
              <h3 className="client-name" title={template.name}>{template.name}</h3>
              <span className="badge">{template.sections} secções</span>
            </div>
            <div className="template-card-body">
              <p style={{ margin: '0 0 8px 0' }}><strong>{template.items}</strong> itens de inspeção</p>
              <p style={{ fontSize: 12, color: '#888', margin: '0 0 12px 0' }}>Atualizado: {new Date(template.lastUpdated).toLocaleDateString('pt-PT')}</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-sm btn-secondary" onClick={() => handleViewTemplate(template.id)}>👁️ Ver detalhes</button>
                <button className="btn btn-sm btn-danger" onClick={() => handleDeleteTemplate(template.id)} style={{ padding: '4px 10px' }}><Icon name="trash" size={12} /></button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {filteredTemplates.length === 0 && (
        <div className="empty-state">
          <div style={{ fontSize: 48, marginBottom: 16 }}>📂</div>
          <p style={{ fontSize: 16, color: '#4B5563', margin: 0 }}>{searchTerm ? 'Nenhum cliente encontrado.' : 'Nenhum template carregado.'}</p>
          <p style={{ color: '#888', fontSize: 14 }}>{searchTerm ? 'Tente outro termo.' : 'Clique em "Importar Excel" para carregar.'}</p>
        </div>
      )}

      <style>{`
        .templates-page { padding: 0; }
        .page-header { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 16px; margin-bottom: 20px; }
        .page-title { font-size: 18px; font-weight: 600; color: #1E2A3A; }
        .page-sub { font-size: 13px; color: #888; margin-top: 2px; }
        .header-actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
        .search-input { padding: 8px 14px; border: 1px solid #D1D5DB; border-radius: 6px; font-size: 13px; min-width: 200px; background: white; }
        .search-input:focus { outline: none; border-color: #3B82F6; box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.1); }
        .templates-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; margin-top: 16px; }
        .template-card { background: white; border: 1px solid #E5E7EB; border-radius: 10px; padding: 16px 18px; transition: all 0.2s ease; }
        .template-card:hover { border-color: #3B82F6; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
        .template-card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
        .client-name { margin: 0; font-size: 15px; font-weight: 500; color: #1E2A3A; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 160px; }
        .badge { background: #F3F4F6; padding: 2px 12px; border-radius: 12px; font-size: 11px; color: #4B5563; font-weight: 500; white-space: nowrap; }
        .badge-ok { background: #D1FAE5; color: #065F46; }
        .badge-progress { background: #DBEAFE; color: #1E40AF; }
        .template-card-body { color: #6B7280; font-size: 13px; }
        .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border: none; border-radius: 6px; font-size: 13px; font-weight: 500; cursor: pointer; transition: all 0.2s ease; }
        .btn-primary { background: #1E2A3A; color: white; }
        .btn-primary:hover { background: #2D3A4A; }
        .btn-secondary { background: #F3F4F6; color: #374151; }
        .btn-secondary:hover { background: #E5E7EB; }
        .btn-danger { background: #FEF2F2; color: #DC2626; }
        .btn-danger:hover { background: #FEE2E2; }
        .btn-sm { padding: 4px 12px; font-size: 12px; }
        .empty-state { text-align: center; padding: 60px 20px; background: #F9FAFB; border-radius: 12px; border: 1px dashed #D1D5DB; }
        .template-detail-modal { max-width: 700px !important; max-height: 90vh; }
        .template-detail-modal .modal-body { padding: 16px 20px; }
        @media (max-width: 600px) { .page-header { flex-direction: column; } .header-actions { width: 100%; } .search-input { min-width: 100%; } .templates-grid { grid-template-columns: 1fr; } }
      `}</style>
    </div>
  );
}

// ============================================================
// AUDIT PAGE
// ============================================================
export function AuditPage({ auditLogs, users }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState('');

  // Extrair meses únicos dos logs para o filtro
  const availableMonths = [...new Set(
    auditLogs
      .map(log => {
        const d = new Date(log.timestamp);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      })
      .filter(Boolean)
  )].sort().reverse();

  // Resolver nome do utilizador: tentar match pelo nome, senão mostrar o que está no log
  const resolveUserName = (logUserName) => {
    if (!logUserName || logUserName === 'Sistema') return 'Sistema';
    // Se temos users, verificar se o nome existe na lista actual
    if (users && users.length > 0) {
      const match = users.find(u => u.name === logUserName);
      if (match) return match.name;
    }
    // Marcar utilizadores que já não existem
    return logUserName;
  };

  // Verificar se utilizador ainda existe
  const isUserActive = (logUserName) => {
    if (!logUserName || logUserName === 'Sistema') return true;
    if (users && users.length > 0) {
      return users.some(u => u.name === logUserName);
    }
    return true;
  };

  let filtered = auditLogs;
  if (filter !== 'all') filtered = filtered.filter(log => log.type === filter);
  if (monthFilter) {
    filtered = filtered.filter(log => {
      const d = new Date(log.timestamp);
      const logMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return logMonth === monthFilter;
    });
  }
  if (search) {
    const term = search.toLowerCase();
    filtered = filtered.filter(log => 
      log.user.toLowerCase().includes(term) || 
      log.action.toLowerCase().includes(term) ||
      (log.detail || '').toLowerCase().includes(term)
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-title">Registo de Auditoria</div>
          <div className="page-sub">{auditLogs.length} registos • {filtered.length} filtrados</div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input type="text" placeholder="Buscar..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ padding: '6px 12px', border: '1px solid #D1D5DB', borderRadius: 6, fontSize: 13 }} />
          <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} style={{ padding: '6px 12px', border: '1px solid #D1D5DB', borderRadius: 6, fontSize: 13, background: 'white' }}>
            <option value="">Todos os meses</option>
            {availableMonths.map(m => {
              const [y, mo] = m.split('-');
              const label = new Date(y, mo - 1).toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
              const count = auditLogs.filter(log => {
                const d = new Date(log.timestamp);
                return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === m;
              }).length;
              return <option key={m} value={m}>{label} ({count})</option>;
            })}
          </select>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ padding: '6px 12px', border: '1px solid #D1D5DB', borderRadius: 6, fontSize: 13, background: 'white' }}>
            <option value="all">Todos</option>
            <option value="login">Login</option>
            <option value="logout">Logout</option>
            <option value="schedule">Agendamento</option>
            <option value="notification">Notificações</option>
            <option value="capa_alert">Alertas CAPA</option>
            <option value="system">Sistema</option>
          </select>
        </div>
      </div>
      <div className="table-wrap">
        <table className="audit-table">
          <thead>
            <tr>
              <th>Data/Hora</th>
              <th>Utilizador</th>
              <th>Ação</th>
              <th>Tipo</th>
              <th>Detalhes</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr><td colSpan={5} style={{ textAlign: 'center', padding: '30px', color: '#888' }}>
                {search || monthFilter ? 'Nenhum registo encontrado com os filtros aplicados.' : 'Nenhum registo ainda.'}
              </td></tr>
            )}
            {filtered.map(log => {
              const userName = resolveUserName(log.user);
              const userActive = isUserActive(log.user);
              return (
                <tr key={log.id}>
                  <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{new Date(log.timestamp).toLocaleString('pt-PT')}</td>
                  <td style={{ fontWeight: 500 }}>
                    {userName}
                    {!userActive && <span style={{ fontSize: 9, color: '#A32D2D', marginLeft: 6, fontWeight: 400 }}>(inactivo)</span>}
                  </td>
                  <td>{log.action}</td>
                  <td>
                    <span className={`badge ${log.type === 'login' ? 'badge-ok' : log.type === 'logout' ? 'badge-closed' : log.type === 'capa_alert' ? 'badge-danger' : 'badge-progress'}`}>
                      {log.type}
                    </span>
                  </td>
                  <td style={{ fontSize: 13, color: '#4B5563' }}>{log.detail}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================
// COMPONENTE AUXILIAR
// ============================================================
function StatsRow({ label, value, onClick }) {
  return (
    <div 
      style={{ 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center',
        padding: '10px 0', 
        borderBottom: '1px solid #E5E7EB',
        cursor: onClick ? 'pointer' : 'default'
      }}
      onClick={onClick}
    >
      <span style={{ color: '#6B7280', fontSize: 13 }}>{label}</span>
      <span style={{ fontWeight: 600, fontSize: 14 }}>{value}</span>
    </div>
  );
}

// ============================================================
// SETTINGS PAGE COM LIMPEZA DO SUPABASE
// ============================================================
export function SettingsPage({ inspections, setInspections }) {
  const fileInputRef = useRef(null);
  const [stats, setStats] = useState({
    inspections: 0,
    users: 0,
    locations: 0,
    templates: 0,
    logs: 0,
    storageKB: "0.0",
    supabaseCount: null
  });
  const [cleanupStatus, setCleanupStatus] = useState(null);
  const [deleteDate, setDeleteDate] = useState('');

  useEffect(() => {
    loadStats();
  }, [inspections]);

  const loadStats = async () => {
    try {
      const [insp, users, locs, logs] = await Promise.all([
        dataStore.get("fims_inspections"),
        dataStore.get("fims_users"),
        dataStore.get("fims_locations"),
        dataStore.get("fims_logs"),
      ]);

      const templates = JSON.parse(localStorage.getItem("fims_template_clients") || "[]");

      let total = 0;
      for (let key in localStorage) {
        if (localStorage.hasOwnProperty(key)) {
          total += localStorage[key].length * 2;
        }
      }

      setStats(prev => ({
        ...prev,
        inspections: (insp || []).length,
        users: (users || []).length,
        locations: (locs || []).length,
        templates: templates.length,
        logs: (logs || []).length,
        storageKB: (total / 1024).toFixed(1)
      }));

      // Buscar contagem do Supabase em background
      dataService.countInspections().then(result => {
        if (result.success) {
          setStats(prev => ({ ...prev, supabaseCount: result.count }));
        }
      });
    } catch (err) {
      console.error("Error loading stats:", err);
    }
  };

  // ============================================================
  // ELIMINAR TODAS AS INSPEÇÕES (LOCAL + SUPABASE)
  // ============================================================
  const handleDeleteAllInspections = async () => {
    if (!window.confirm('⚠️ ATENÇÃO: Todas as inspeções serão eliminadas PERMANENTEMENTE do Supabase e localmente.')) return;
    if (!window.confirm('🔥 ÚLTIMA CHANCE: Esta acção é IRREVERSÍVEL! Continuar?')) return;

    setCleanupStatus('loading');

    try {
      // 1. Eliminar do Supabase
      const result = await dataService.deleteAllInspections();
      
      if (result.success) {
        // 2. Eliminar localmente
        setInspections([]);
        await dataStore.remove('fims_inspections');
        
        // 3. Recarregar stats
        await loadStats();
        
        setCleanupStatus('success');
        setTimeout(() => setCleanupStatus(null), 3000);
      } else {
        setCleanupStatus('error');
        alert('Erro ao eliminar: ' + result.error);
      }
    } catch (err) {
      setCleanupStatus('error');
      alert('Erro: ' + err.message);
    }
  };

  // ============================================================
  // ELIMINAR INSPEÇÕES POR DATA (LOCAL + SUPABASE)
  // ============================================================
  const handleDeleteByDate = async () => {
    if (!deleteDate) {
      setDeleteDate(new Date().toISOString().split("T")[0]);
      return;
    }

    setCleanupStatus('loading');

    try {
      const result = await dataService.deleteInspectionsBeforeDate(deleteDate);
      
      if (result.success) {
        // Recarregar do Supabase
        const freshResult = await dataService.fetchInspections();
        if (freshResult.success) {
          setInspections(freshResult.inspections);
          await dataStore.set('fims_inspections', freshResult.inspections);
        }
        
        await loadStats();
        setCleanupStatus('success');
        alert(`✅ Eliminadas ${result.deleted} inspeções anteriores a ${deleteDate}`);
        setDeleteDate('');
        setTimeout(() => setCleanupStatus(null), 3000);
      } else {
        setCleanupStatus('error');
        alert('Erro: ' + (result.error || result.message));
      }
    } catch (err) {
      setCleanupStatus('error');
      alert('Erro: ' + err.message);
    }
  };

  // ============================================================
  // SINCRONIZAR LOCAL → SUPABASE
  // ============================================================
  const handleSyncToSupabase = async () => {
    setCleanupStatus('loading');
    
    try {
      const localInspections = await dataStore.get('fims_inspections') || [];
      
      if (localInspections.length === 0) {
        setCleanupStatus('error');
        alert('Nenhuma inspeção local para sincronizar.');
        return;
      }

      const result = await dataService.syncInspections(localInspections);
      
      if (result) {
        await loadStats();
        setCleanupStatus('success');
        alert(`✅ ${localInspections.length} inspeções sincronizadas com o Supabase.`);
        setTimeout(() => setCleanupStatus(null), 3000);
      } else {
        setCleanupStatus('error');
        alert('Erro ao sincronizar.');
      }
    } catch (err) {
      setCleanupStatus('error');
      alert('Erro: ' + err.message);
    }
  };

  // ============================================================
  // PUXAR DO SUPABASE (substitui local)
  // ============================================================
  const handlePullFromSupabase = async () => {
    setCleanupStatus('loading');
    
    try {
      const result = await dataService.fetchInspections();
      
      if (result.success) {
        setInspections(result.inspections);
        await dataStore.set('fims_inspections', result.inspections);
        
        await loadStats();
        setCleanupStatus('success');
        alert(`✅ ${result.inspections.length} inspeções puxadas do Supabase.`);
        setTimeout(() => setCleanupStatus(null), 3000);
      } else {
        setCleanupStatus('error');
        alert('Erro ao buscar do Supabase.');
      }
    } catch (err) {
      setCleanupStatus('error');
      alert('Erro: ' + err.message);
    }
  };

  // ============================================================
  // BACKUP & RESTORE
  // ============================================================
  const handleExport = async () => {
    try {
      const [inspections, users, locations, logs] = await Promise.all([
        dataStore.get("fims_inspections"),
        dataStore.get("fims_users"),
        dataStore.get("fims_locations"),
        dataStore.get("fims_logs"),
      ]);

      const backupData = {
        fims_inspections: inspections || [],
        fims_users: users || [],
        fims_locations: locations || [],
        fims_logs: logs || [],
        fims_notifs: JSON.parse(localStorage.getItem("fims_notifs") || "[]"),
        fims_messages: JSON.parse(localStorage.getItem("fims_messages") || "[]"),
        fims_announcements: JSON.parse(localStorage.getItem("fims_announcements") || "[]"),
        fims_dismissed: JSON.parse(localStorage.getItem("fims_dismissed") || "[]"),
        fims_current_user: JSON.parse(localStorage.getItem("fims_current_user") || "null"),
        fims_templates: JSON.parse(localStorage.getItem("fims_templates") || "{}"),
        fims_template_clients: JSON.parse(localStorage.getItem("fims_template_clients") || "[]"),
        exportDate: new Date().toISOString(),
        version: "FIMS v1.0.0"
      };

      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `FIMS_Backup_${new Date().toISOString().split("T")[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert("Erro ao criar backup.");
    }
  };

  const handleImport = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!window.confirm("⚠️ ATENÇÃO: Restaurar um backup irá SOBRESCREVER todos os dados atuais. Tem certeza?")) {
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(event.target.result);

        if (data.fims_inspections) await dataStore.set("fims_inspections", data.fims_inspections);
        if (data.fims_users) await dataStore.set("fims_users", data.fims_users);
        if (data.fims_locations) await dataStore.set("fims_locations", data.fims_locations);
        if (data.fims_logs) await dataStore.set("fims_logs", data.fims_logs);

        const lightKeys = [
          "fims_notifs", "fims_messages", "fims_announcements",
          "fims_dismissed", "fims_current_user", "fims_templates", "fims_template_clients"
        ];

        lightKeys.forEach(key => {
          if (data[key] !== null && data[key] !== undefined) {
            localStorage.setItem(key, JSON.stringify(data[key]));
          }
        });

        alert("✅ Backup restaurado com sucesso! A aplicação vai recarregar.");
        window.location.reload();
      } catch (err) {
        alert("❌ Erro: Arquivo de backup inválido.");
        console.error(err);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleClearTemplates = () => {
    if (!window.confirm("⚠️ Tem certeza que deseja remover TODOS os templates importados?")) return;
    localStorage.removeItem('fims_templates');
    localStorage.removeItem('fims_template_clients');
    alert("Templates removidos com sucesso.");
    window.location.reload();
  };

  const handleClearAll = async () => {
    if (!window.confirm("⚠️ ATENÇÃO: Isso irá apagar TODOS os dados. Tem certeza?")) return;
    if (!window.confirm("🔥 ÚLTIMO AVISO: Esta ação é IRREVERSÍVEL!")) return;

    await dataStore.clear();
    localStorage.clear();
    alert("Todos os dados foram removidos. A aplicação vai recarregar.");
    window.location.reload();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-title">⚙️ Configurações do Sistema</div>
          <div className="page-sub">Gestão de dados, sincronização e backup</div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* CONFIGURAÇÃO DE NOTIFICAÇÕES */}
      {/* ============================================================ */}
      <NotificationSettingsCard />

      {/* ============================================================ */}
      {/* GESTÃO DE INSPEÇÕES COM SUPABASE */}
      {/* ============================================================ */}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: 15, marginBottom: 12, color: "#1E2A3A", display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>🗄️ Gestão de Inspeções</span>
          {stats.supabaseCount !== null && (
            <span className="badge" style={{ background: stats.supabaseCount === stats.inspections ? '#D1FAE5' : '#FEE2E2' }}>
              {stats.supabaseCount === stats.inspections ? '✓ Sincronizado' : `⚠️ ${stats.supabaseCount} no Supabase vs ${stats.inspections} local`}
            </span>
          )}
        </h3>
        
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
          <div style={{ background: '#F8F7F4', padding: 12, borderRadius: 8, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: '#888' }}>Local</div>
            <div style={{ fontSize: 20, fontWeight: 600 }}>{stats.inspections}</div>
          </div>
          <div style={{ background: '#F8F7F4', padding: 12, borderRadius: 8, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: '#888' }}>Supabase</div>
            <div style={{ fontSize: 20, fontWeight: 600 }}>{stats.supabaseCount ?? '...'}</div>
          </div>
          <div style={{ background: '#F8F7F4', padding: 12, borderRadius: 8, textAlign: 'center' }}>
            <div style={{ fontSize: 11, color: '#888' }}>Diferença</div>
            <div style={{ fontSize: 20, fontWeight: 600, color: stats.supabaseCount === stats.inspections ? '#059669' : '#D97706' }}>
              {stats.supabaseCount !== null ? Math.abs(stats.inspections - stats.supabaseCount) : '...'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
          <button 
            className="btn btn-primary" 
            onClick={handlePullFromSupabase}
            disabled={cleanupStatus === 'loading'}
          >
            {cleanupStatus === 'loading' ? '⏳ Puxando...' : '⬇️ Puxar do Supabase'}
          </button>
          <button 
            className="btn btn-secondary" 
            onClick={handleSyncToSupabase}
            disabled={cleanupStatus === 'loading'}
          >
            {cleanupStatus === 'loading' ? '⏳ Sincronizando...' : '⬆️ Enviar para Supabase'}
          </button>
        </div>

        {cleanupStatus === 'success' && (
          <div style={{ background: '#ECFDF5', padding: 10, borderRadius: 6, marginBottom: 16, color: '#065F46', fontSize: 13 }}>
            ✅ Operação concluída com sucesso!
          </div>
        )}
        {cleanupStatus === 'error' && (
          <div style={{ background: '#FEF2F2', padding: 10, borderRadius: 6, marginBottom: 16, color: '#991B1B', fontSize: 13 }}>
            ❌ Erro na operação
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* LIMPEZA DE DADOS */}
      {/* ============================================================ */}
      <div className="card" style={{ marginBottom: 16, border: '1px solid #FCA5A5' }}>
        <h3 style={{ fontSize: 15, marginBottom: 12, color: '#A32D2D', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>⚠️ Zona de Perigo</span>
        </h3>
        <p style={{ color: '#993C1D', fontSize: 13, marginBottom: 16 }}>
          Estas acções são irreversíveis. Os dados serão eliminados do Supabase e de todos os dispositivos.
        </p>

        {/* Eliminar por data */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 8, color: '#555' }}>
            📅 Eliminar inspeções anteriores a uma data específica:
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <input 
              type="date" 
              value={deleteDate}
              onChange={e => setDeleteDate(e.target.value)}
              style={{ padding: '8px 12px', border: '1px solid #D1D5DB', borderRadius: 6, fontSize: 13 }}
            />
            <button 
              className="btn btn-secondary"
              style={{ borderColor: '#EF9F27', color: '#92400E' }}
              onClick={handleDeleteByDate}
              disabled={!deleteDate || cleanupStatus === 'loading'}
            >
              {cleanupStatus === 'loading' ? 'Eliminando...' : '🗑️ Eliminar Anteriores a'}
            </button>
          </div>
        </div>

        {/* Eliminar todas */}
        <button 
          className="btn btn-danger" 
          onClick={handleDeleteAllInspections}
          disabled={cleanupStatus === 'loading'}
          style={{ width: '100%', justifyContent: 'center', background: '#FEE2E2', borderColor: '#FCA5A5', color: '#A32D2D' }}
        >
          {cleanupStatus === 'loading' ? '⏳ Eliminando...' : '🗑️ ELIMINAR TODAS AS INSPEÇÕES'}
        </button>
      </div>

      {/* ============================================================ */}
      {/* BACKUP & RECOVERY */}
      {/* ============================================================ */}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: 15, marginBottom: 12, color: "#1E2A3A" }}>💾 Backup & Recovery</h3>
        <p style={{ fontSize: 13, color: "#666", marginBottom: 16 }}>
          Faça download de um backup completo. Guarde num local seguro para restaurar se necessário.
        </p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button className="btn btn-primary" onClick={handleExport}>
            <Icon name="download" size={14} /> Download Backup (.json)
          </button>
          <button className="btn btn-secondary" onClick={() => fileInputRef.current.click()}>
            <Icon name="upload" size={14} /> Restaurar Backup
          </button>
          <input ref={fileInputRef} type="file" accept=".json" style={{ display: "none" }} onChange={handleImport} />
        </div>
      </div>

      {/* ============================================================ */}
      {/* ESTATÍSTICAS */}
      {/* ============================================================ */}
      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: 15, marginBottom: 12, color: "#1E2A3A" }}>📊 Estatísticas</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 12 }}>
          {[
            ["Inspeções", stats.inspections],
            ["Utilizadores", stats.users],
            ["Localizações", stats.locations],
            ["Templates", stats.templates],
            ["Registos", stats.logs],
            ["Armazenamento", stats.storageKB + ' KB']
          ].map(([k, v]) => (
            <div key={k} style={{ background: "#F8F7F4", borderRadius: 8, padding: "10px 14px" }}>
              <div style={{ fontSize: 11, color: "#888" }}>{k}</div>
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>{v}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ============================================================ */}
      {/* LIMPEZA LOCAL */}
      {/* ============================================================ */}
      <div className="card">
        <h3 style={{ fontSize: 15, marginBottom: 12, color: "#1E2A3A" }}>🧹 Limpeza Local</h3>
        <p style={{ fontSize: 13, color: "#666", marginBottom: 16 }}>
          ⚠️ Estas acções só afectam dados locais (não o Supabase).
        </p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button className="btn btn-secondary" onClick={handleClearTemplates}>
            <Icon name="trash" size={14} /> Remover Templates Locais
          </button>
          <button className="btn btn-danger" onClick={handleClearAll} style={{ background: '#FEE2E2', borderColor: '#FCA5A5', color: '#A32D2D' }}>
            <Icon name="trash" size={14} /> 🔴 Apagar Tudo (Local)
          </button>
        </div>
      </div>

      <style>{`
        .badge { background: #F3F4F6; padding: 2px 12px; border-radius: 12px; font-size: 11px; color: #4B5563; font-weight: 500; white-space: nowrap; }
        .badge-ok { background: #D1FAE5; color: #065F46; }
        .badge-progress { background: #DBEAFE; color: #1E40AF; }
        .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; border: 1px solid transparent; border-radius: 6px; font-size: 13px; font-weight: 500; cursor: pointer; transition: all 0.2s ease; }
        .btn-primary { background: #1E2A3A; color: white; border-color: #1E2A3A; }
        .btn-primary:hover { background: #2D3A4A; }
        .btn-primary:disabled { background: #9CA3AF; cursor: not-allowed; }
        .btn-secondary { background: #F3F4F6; color: #374151; border-color: #E5E7EB; }
        .btn-secondary:hover { background: #E5E7EB; }
        .btn-secondary:disabled { background: #E5E7EB; color: #9CA3AF; cursor: not-allowed; }
        .btn-danger { background: #FEF2F2; color: #DC2626; border-color: #FCA5A5; }
        .btn-danger:hover { background: #FEE2E2; }
        .btn-danger:disabled { background: #FEE2E2; color: #9CA3AF; cursor: not-allowed; }
      `}</style>
    </div>
  );
}


export function ActivityReport({ auditLogs, users }) {
  const [timings, setTimings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterUser, setFilterUser] = useState('all');
  const [filterType, setFilterType] = useState('all');

  useEffect(() => {
    const fetchTimings = async () => {
      try {
        const { supabase } = await import('../lib/supabase');
        const { data } = await supabase.from('fims_inspection_timings').select('*').order('created_at', { ascending: false }).limit(50);
        setTimings(data || []);
      } catch (e) { console.warn('Failed to fetch timings:', e); }
      setLoading(false);
    };
    fetchTimings();
  }, []);

  const completedTimings = timings.filter(t => t.duration_minutes > 0);
  const avgDuration = completedTimings.length ? Math.round(completedTimings.reduce((s, t) => s + t.duration_minutes, 0) / completedTimings.length) : 0;

  let filteredTimings = timings;
  if (filterUser !== 'all') filteredTimings = filteredTimings.filter(t => String(t.inspector_id) === filterUser);
  let filteredLogs = auditLogs;
  if (filterType !== 'all') filteredLogs = filteredLogs.filter(l => l.type === filterType);
  if (filterUser !== 'all') { const u = users.find(x => String(x.id) === filterUser); if (u) filteredLogs = filteredLogs.filter(l => l.user === u.name); }

  const fmtDur = (min) => { if (!min || min <= 0) return '—'; if (min < 60) return min + ' min'; return Math.floor(min / 60) + 'h ' + (min % 60) + 'min'; };

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-title">Relatório de Atividade</div>
          <div className="page-sub">Tempos de inspeção + registos de auditoria</div>
        </div>
      </div>
      <div className="metric-grid">
        <div className="metric-card"><div className="metric-label">Inspeções Cronometradas</div><div className="metric-value">{completedTimings.length}</div></div>
        <div className="metric-card"><div className="metric-label">Duração Média</div><div className="metric-value" style={{ color: '#0F6E56' }}>{fmtDur(avgDuration)}</div></div>
        <div className="metric-card"><div className="metric-label">Ações Registadas</div><div className="metric-value">{auditLogs.length}</div></div>
      </div>
      <div className="card" style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={filterUser} onChange={e => setFilterUser(e.target.value)} className="form-select" style={{ width: 'auto' }}>
          <option value="all">Todos os Utilizadores</option>
          {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select value={filterType} onChange={e => setFilterType(e.target.value)} className="form-select" style={{ width: 'auto' }}>
          <option value="all">Todos os Tipos</option>
          <option value="inspection">Inspeção</option>
          <option value="review">Revisão</option>
          <option value="report">Relatório</option>
          <option value="login">Login</option>
          <option value="notification">Notificação</option>
        </select>
      </div>
      <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: 12, borderBottom: '1px solid #eee' }}><h3 style={{ fontSize: 14, margin: 0, color: '#1E2A3A' }}>Tempo de Inspeção</h3></div>
        <div style={{ maxHeight: 300, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead style={{ position: 'sticky', top: 0, background: '#F8F7F4' }}><tr>{['Inspetor', 'Local', 'Início', 'Fim', 'Duração', 'Pausas'].map(h => <th key={h} style={{ textAlign: 'left', padding: '8px 6px', borderBottom: '1px solid #eee', color: '#6B7280', fontWeight: 600, fontSize: 11 }}>{h}</th>)}</tr></thead>
            <tbody>
              {filteredTimings.length === 0 && <tr><td colSpan={6} style={{ padding: 20, textAlign: 'center', color: '#888' }}>Sem dados de tempo.</td></tr>}
              {filteredTimings.map(t => (
                <tr key={t.id} style={{ borderBottom: '1px solid #f3f3f3' }}>
                  <td style={{ padding: '6px' }}>{t.inspector_name || '—'}</td>
                  <td style={{ padding: '6px' }}>{t.location_name || '—'}</td>
                  <td style={{ padding: '6px', color: '#6B7280', fontSize: 11 }}>{t.start_time ? new Date(t.start_time).toLocaleString('pt-PT') : '—'}</td>
                  <td style={{ padding: '6px', color: '#6B7280', fontSize: 11 }}>{t.end_time ? new Date(t.end_time).toLocaleString('pt-PT') : '—'}</td>
                  <td style={{ padding: '6px', fontWeight: 600, color: t.duration_minutes > 60 ? '#A32D2D' : '#0F6E56' }}>{fmtDur(t.duration_minutes)}</td>
                  <td style={{ padding: '6px', color: '#9CA3AF' }}>{(t.pause_history || []).filter(p => p.event === 'pause').length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: 12, borderBottom: '1px solid #eee' }}><h3 style={{ fontSize: 14, margin: 0, color: '#1E2A3A' }}>Registos de Auditoria</h3></div>
        <div style={{ maxHeight: 300, overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead style={{ position: 'sticky', top: 0, background: '#F8F7F4' }}><tr>{['Utilizador', 'Ação', 'Tipo', 'Detalhe', 'Data'].map(h => <th key={h} style={{ textAlign: 'left', padding: '8px 6px', borderBottom: '1px solid #eee', color: '#6B7280', fontWeight: 600, fontSize: 11 }}>{h}</th>)}</tr></thead>
            <tbody>
              {filteredLogs.length === 0 && <tr><td colSpan={5} style={{ padding: 20, textAlign: 'center', color: '#888' }}>Sem registos.</td></tr>}
              {filteredLogs.slice(0, 50).map(log => (
                <tr key={log.id || log.timestamp} style={{ borderBottom: '1px solid #f3f3f3' }}>
                  <td style={{ padding: '6px', fontWeight: 500 }}>{log.user || '—'}</td>
                  <td style={{ padding: '6px' }}>{log.action || '—'}</td>
                  <td style={{ padding: '6px' }}><span className="badge" style={{ background: '#378ADD', color: 'white', fontSize: 10 }}>{log.type}</span></td>
                  <td style={{ padding: '6px', color: '#6B7280', fontSize: 11 }}>{log.detail || ''}</td>
                  <td style={{ padding: '6px', color: '#9CA3AF', fontSize: 11 }}>{log.timestamp ? new Date(log.timestamp).toLocaleString('pt-PT') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
