// src/services/dataService.js
import { supabase } from '../lib/supabase';

// Mapeia uma linha de fims_locations para o objecto de localização da app,
// preservando os campos de lifecycle W4 (is_active, source, deleted_*, audit).
function mapLocationRow(row) {
  if (!row) return null;
  const data = (row.data && typeof row.data === "object") ? row.data : {};
  return {
    ...data,
    id: data.id != null ? data.id : row.id,
    name: row.name || data.name || "",
    address: row.address || data.address || "",
    supervisor_id: row.supervisor_id != null ? row.supervisor_id : (data.supervisor_id != null ? data.supervisor_id : null),
    is_active: row.is_active !== false,
    source: row.source || "app",
    deleted_at: row.deleted_at || null,
    deleted_by: row.deleted_by || null,
    deleted_by_name: row.deleted_by_name || null,
    created_at: row.created_at || null,
    created_by_name: row.created_by_name || null,
    updated_at: row.updated_at || null,
  };
}

export const dataService = {
  async fetchInspections() {
    try {
      const { data, error } = await supabase
        .from('fims_inspections')
        .select('*')
        .order('created_at', { ascending: false });
        
      if (error) { 
        console.warn('[dataService] fetchInspections error:', error.message); 
        return { success: false, inspections: [] }; 
      }
      
      const inspections = (data || []).map(row => {
        const dataContent = row.data || {};
        return {
          ...dataContent,
          id: row.id,
          inspector_id: row.inspector_id || dataContent.inspector_id,
          inspector_name: row.inspector_name || dataContent.inspector_name,
          status: row.status || dataContent.status,
          date: row.date || dataContent.date,
          location_name: row.location_name || dataContent.location_name,
          location_id: row.location_id || dataContent.location_id,
          alert_level: row.alert_level || dataContent.alert_level,
          type: row.type || dataContent.type,
          items: dataContent.items || [],
          sections: dataContent.sections || [],
          photosByItem: dataContent.photosByItem || {}, 
          updated_at: row.updated_at,
          created_at: row.created_at
        };
      });
      
      console.log(`[dataService] Fetched ${inspections.length} inspections`);
      
      const withInspector = inspections.filter(i => i.inspector_id);
      if (withInspector.length > 0) {
        const uniqueIds = [...new Set(withInspector.map(i => i.inspector_id))];
        console.log('[dataService] Inspector IDs encontrados:', uniqueIds.slice(0, 10));
      }
      
      return { success: true, inspections };
    } catch (error) { 
      console.error('[dataService] fetchInspections exception:', error); 
      return { success: false, inspections: [] }; 
    }
  },

  async fetchUsers() {
    try {
      // ID canónico: fims_users.user_id ('usr_*') — corrige IDN-001.
      // O id numérico vai em dbId apenas para referência interna.
      const { data, error } = await supabase
        .from('fims_users')
        .select('id, user_id, name, email, role, active');

      if (error) {
        console.warn('[dataService] fetchUsers error:', error.message);
        return { success: false, users: [] };
      }

      const users = (data || []).map(row => ({
        id: row.user_id || String(row.id), // canónico
        dbId: row.id,
        name: row.name || 'Sem Nome',
        email: row.email || '',
        role: row.role || 'inspector',
        active: row.active !== false
      }));

      return { success: true, users };
    } catch (error) {
      console.error('[dataService] fetchUsers exception:', error);
      return { success: false, users: [] };
    }
  },

  // Último motivo de falha de gravação (para mostrar ao utilizador em vez de
  // um genérico "ligação indisponível" que esconde a causa real).
  lastSaveError: '',

  // Gravação com timeout determinístico: com ligação morta/instável (muito
  // comum em dados móveis), o fetch pode ficar pendurado minutos sem resposta.
  _NET_TIMEOUT_MS: 25000,
  _withTimeout(promise, label) {
    let timer;
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve({ error: { message: `${label}: sem resposta do servidor em ${this._NET_TIMEOUT_MS / 1000}s (ligação instável).` } }), this._NET_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  },

  async saveInspection(inspection) {
    this.lastSaveError = '';
    try {
      // BUSCAR DADOS EXISTENTES NO BANCO PARA EVITAR SOBRESCREVER ITENS/FOTOS
      const select = supabase
        .from('fims_inspections')
        .select('data')
        .eq('id', String(inspection.id))
        .single();
      const { data: existingRow } = await this._withTimeout(select, 'Leitura');

      const existingData = existingRow?.data || {};

      // FUSÃO PROFUNDA: Garantir que não apagamos itens e fotos se a atualização for parcial
      const mergedData = {
        ...existingData,
        ...inspection,
        items: (inspection.items && inspection.items.length > 0) ? inspection.items : (existingData.items || []),
        sections: (inspection.sections && inspection.sections.length > 0) ? inspection.sections : (existingData.sections || []),
        photosByItem: (inspection.photosByItem && Object.keys(inspection.photosByItem).length > 0) ? inspection.photosByItem : (existingData.photosByItem || {}),
      };

      const row = {
        id: String(inspection.id),
        data: mergedData,  // Guardar os dados fundidos no JSONB
        inspector_id: String(inspection.inspector_id || ''),
        inspector_name: inspection.inspector_name || null,
        status: inspection.status || 'pending',
        date: inspection.date || null,
        location_name: inspection.location_name || null,
        location_id: inspection.location_id ? String(inspection.location_id) : null,
        alert_level: inspection.alert_level || 'ok',
        type: inspection.type || 'inspection',
        updated_at: new Date().toISOString()
      };

      // JSON seguro: deteta referências circulares/valores não serializáveis
      // ANTES de chamar o servidor (senão a falha é enigmática).
      let safeRow;
      try {
        safeRow = JSON.parse(JSON.stringify(row));
      } catch (e) {
        this.lastSaveError = 'Dados da inspeção não são serializáveis (referência circular?).';
        console.error('[dataService] saveInspection: payload não serializável:', e);
        return false;
      }

      const { error } = await this._withTimeout(supabase.from('fims_inspections').upsert(safeRow), 'Gravação');
      if (error) {
        this.lastSaveError = error.message || 'erro desconhecido do servidor';
        console.warn('[dataService] saveInspection error:', this.lastSaveError);
        return false;
      }
      // CRITICAL: remove any stale outbox entry for this inspection so a
      // previous draft (queued while offline) doesn't overwrite this save
      // on the next flush. Without this, a submitted inspection can be
      // reverted to in_progress by a stale draft in the outbox.
      this._removeFromOutbox(inspection.id);
      return true;
    } catch (error) {
      this.lastSaveError = (error && (error.message || error.code)) || String(error);
      console.error('[dataService] saveInspection exception:', error);
      return false;
    }
  },

  async deleteInspection(id) {
    try {
      const { error } = await supabase.from('fims_inspections').delete().eq('id', String(id));
      if (error) { console.warn('[dataService] deleteInspection error:', error.message); return false; }
      return true;
    } catch (error) { console.error('[dataService] deleteInspection exception:', error); return false; }
  },

  // ============ OUTBOX — gravação garantida mesmo sem rede ============
  // Se saveInspection falhar (offline/erro de rede), a gravação entra numa
  // fila local e é reenviada automaticamente: no arranque da app, quando a
  // ligação recupera e por intervalo. A última versão de cada inspeção ganha.
  _OUTBOX_KEY: 'fims_outbox',
  _flushing: false,
  _readOutbox() {
    try { return JSON.parse(localStorage.getItem(this._OUTBOX_KEY) || '[]'); } catch { return []; }
  },
  _writeOutbox(queue) {
    try { localStorage.setItem(this._OUTBOX_KEY, JSON.stringify(queue.slice(0, 50))); } catch (e) {}
  },
  // Remove a single inspection from the outbox (used after successful save
  // to prevent stale drafts from overwriting newer state).
  _removeFromOutbox(id) {
    if (!id) return;
    const queue = this._readOutbox().filter(e => String(e.inspection?.id) !== String(id));
    if (queue.length !== this._readOutbox().length) {
      this._writeOutbox(queue);
      console.log(`[dataService] Outbox: entrada removida para ${id} (${queue.length} restantes)`);
    }
  },
  queueInspectionSave(inspection) {
    if (!inspection || !inspection.id) return;
    const queue = this._readOutbox().filter(e => String(e.inspection?.id) !== String(inspection.id));
    queue.push({ ts: Date.now(), inspection });
    this._writeOutbox(queue);
    console.log(`[dataService] Outbox: inspeção ${inspection.id} em fila (${queue.length} pendentes)`);
  },
  outboxSize() { return this._readOutbox().length; },
  async flushOutbox() {
    if (this._flushing) return 0;
    const queue = this._readOutbox();
    if (queue.length === 0) return 0;
    this._flushing = true;
    let sent = 0;
    try {
      for (const entry of queue) {
        const ok = await this.saveInspection(entry.inspection);
        if (!ok) break; // servidor ainda inacessível — manter o resto na fila
        sent++;
        this._writeOutbox(this._readOutbox().filter(e => String(e.inspection?.id) !== String(entry.inspection?.id)));
      }
      if (sent > 0) console.log(`[dataService] Outbox: ${sent} gravação(ões) reenviada(s), ${this.outboxSize()} em fila`);
      return sent;
    } finally { this._flushing = false; }
  },

  async syncInspections(inspections) {
    try {
      if (!inspections || inspections.length === 0) return true;
      
      const rows = inspections.map(i => ({ 
        id: String(i.id), 
        data: i,
        inspector_id: String(i.inspector_id || ''),
        inspector_name: i.inspector_name || null,
        status: i.status || 'pending',
        date: i.date || null,
        location_name: i.location_name || null,
        location_id: i.location_id ? String(i.location_id) : null,
        alert_level: i.alert_level || 'ok',
        type: i.type || 'inspection',
        updated_at: new Date().toISOString() 
      }));
      
      const batchSize = 50;
      let successCount = 0, errorCount = 0;
      
      for (let i = 0; i < rows.length; i += batchSize) {
        const batch = rows.slice(i, i + batchSize);
        const { error } = await supabase.from('fims_inspections').upsert(batch);
        if (error) { 
          console.warn('[dataService] syncBatch error:', error.message); 
          errorCount += batch.length; 
        } else { 
          successCount += batch.length; 
        }
      }
      
      console.log(`[dataService] Synced ${successCount} inspections, ${errorCount} errors`);
      return errorCount === 0;
    } catch (error) { 
      console.error('[dataService] syncInspections exception:', error); 
      return false; 
    }
  },

  // ============================================================
  // LOCATIONS / CLIENTES — W4 lifecycle (CRUD + soft-delete + bulk)
  // Linha de fims_locations: id / data (JSONB com o objecto completo)
  // + colunas top-level para filtros SQL: name, address, supervisor_id,
  //   is_active, source ('seed'|'app'), audit (created_/deleted_).
  // ============================================================
  async fetchLocations() {
    try {
      const { data, error } = await supabase.from('fims_locations').select('*').order('name');
      if (error) { console.warn('[dataService] fetchLocations error:', error.message); return { success: false, locations: [] }; }
      const locations = (data || []).map(row => mapLocationRow(row));
      console.log(`[dataService] Fetched ${locations.length} locations`);
      return { success: true, locations };
    } catch (error) { console.error('[dataService] fetchLocations exception:', error); return { success: false, locations: [] }; }
  },

  async createLocation(fields, user) {
    try {
      const id = String(Date.now());
      const name = (fields.name || "").trim();
      if (!name) return { success: false, error: "O nome do cliente é obrigatório." };
      const supervisor_id = fields.supervisor_id != null && fields.supervisor_id !== "" ? String(fields.supervisor_id) : null;
      const payload = {
        id,
        data: { id, name, address: fields.address || "", supervisor_id: supervisor_id },
        name,
        address: fields.address || null,
        supervisor_id,
        is_active: true,
        source: "app",
        created_by: user?.id || null,
        created_by_name: user?.name || null,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await supabase.from('fims_locations').insert(payload).select().single();
      if (error) { console.warn('[dataService] createLocation error:', error.message); return { success: false, error: error.message }; }
      return { success: true, location: mapLocationRow(data) };
    } catch (e) { console.error('[dataService] createLocation exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  async updateLocation(id, patch, user) {
    try {
      const idStr = String(id);
      const { data: existing, error: fetchErr } = await supabase.from('fims_locations').select('*').eq('id', idStr).single();
      if (fetchErr || !existing) { return { success: false, error: fetchErr?.message || "Cliente não encontrado." }; }
      const prev = mapLocationRow(existing);
      const merged = {
        name: (patch.name !== undefined ? patch.name : prev.name) || "",
        address: patch.address !== undefined ? patch.address : prev.address,
        supervisor_id: patch.supervisor_id !== undefined ? patch.supervisor_id : prev.supervisor_id,
        is_active: patch.is_active !== undefined ? !!patch.is_active : prev.is_active,
      };
      const supervisor_id = merged.supervisor_id != null && merged.supervisor_id !== "" ? String(merged.supervisor_id) : null;
      const update = {
        data: { id: prev.id, name: merged.name, address: merged.address || "", supervisor_id },
        name: merged.name || null,
        address: merged.address || null,
        supervisor_id,
        updated_at: new Date().toISOString(),
      };
      if (patch.is_active !== undefined) update.is_active = !!patch.is_active;
      // Protecção de seed: qualquer edição de produção passa a linha a 'app'
      // para que a sincronização do Excel nunca a sobrescreva.
      if (existing.source === 'seed') update.source = 'app';
      const { data: row, error } = await supabase.from('fims_locations').update(update).eq('id', idStr).select().single();
      if (error) { console.warn('[dataService] updateLocation error:', error.message); return { success: false, error: error.message }; }
      return { success: true, location: mapLocationRow(row) };
    } catch (e) { console.error('[dataService] updateLocation exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  async softDeleteLocation(id, user) {
    try {
      const now = new Date().toISOString();
      const { data, error } = await supabase.from('fims_locations').update({
        deleted_at: now,
        deleted_by: user?.id || null,
        deleted_by_name: user?.name || null,
        is_active: false,
        source: 'app', // decisão de produção: proteger contra sync de seed
        updated_at: now,
      }).eq('id', String(id)).select().single();
      if (error) { console.warn('[dataService] softDeleteLocation error:', error.message); return { success: false, error: error.message }; }
      return { success: true, location: mapLocationRow(data) };
    } catch (e) { console.error('[dataService] softDeleteLocation exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  async restoreLocation(id) {
    try {
      const { data, error } = await supabase.from('fims_locations').update({
        deleted_at: null,
        deleted_by: null,
        deleted_by_name: null,
        is_active: true,
        source: 'app', // restaurado por decisão de produção
        updated_at: new Date().toISOString(),
      }).eq('id', String(id)).select().single();
      if (error) { console.warn('[dataService] restoreLocation error:', error.message); return { success: false, error: error.message }; }
      return { success: true, location: mapLocationRow(data) };
    } catch (e) { console.error('[dataService] restoreLocation exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  async hardDeleteLocation(id) {
    try {
      const { error } = await supabase.from('fims_locations').delete().eq('id', String(id));
      if (error) { console.warn('[dataService] hardDeleteLocation error:', error.message); return { success: false, error: error.message }; }
      return { success: true };
    } catch (e) { console.error('[dataService] hardDeleteLocation exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  async bulkSetLocationsActive(ids, active) {
    try {
      const { data, error } = await supabase.from('fims_locations')
        .update({ is_active: !!active, updated_at: new Date().toISOString() })
        .in('id', (ids || []).map(String)).select();
      if (error) { console.warn('[dataService] bulkSetLocationsActive error:', error.message); return { success: false, error: error.message }; }
      return { success: true, locations: (data || []).map(mapLocationRow) };
    } catch (e) { console.error('[dataService] bulkSetLocationsActive exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  async bulkSoftDeleteLocations(ids, user) {
    try {
      const now = new Date().toISOString();
      const { data, error } = await supabase.from('fims_locations')
        .update({
          deleted_at: now,
          deleted_by: user?.id || null,
          deleted_by_name: user?.name || null,
          is_active: false,
          source: 'app',
          updated_at: now,
        })
        .in('id', (ids || []).map(String)).select();
      if (error) { console.warn('[dataService] bulkSoftDeleteLocations error:', error.message); return { success: false, error: error.message }; }
      return { success: true, locations: (data || []).map(mapLocationRow) };
    } catch (e) { console.error('[dataService] bulkSoftDeleteLocations exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  // Sincronização PROTEGIDA da lista oficial (Excel/SEED_LOCATIONS):
  //   • insere clientes de seed que faltam na BD (source='seed');
  //   • actualiza APENAS linhas ainda marcadas source='seed' (dados oficiais);
  //   • NUNCA toca em linhas source='app' (criadas/editadas/removidas em produção).
  async syncSeedLocations(seedLocations) {
    try {
      const { data: existingRows, error } = await supabase.from('fims_locations').select('id, source, deleted_at');
      if (error) return { success: false, error: error.message };
      const byId = new Map((existingRows || []).map(r => [String(r.id), r]));
      let inserted = 0, updated = 0, protectedCount = 0;
      for (const seed of seedLocations || []) {
        const row = byId.get(String(seed.id));
        if (!row) {
          const { error: insErr } = await supabase.from('fims_locations').insert({
            id: String(seed.id),
            data: seed,
            name: seed.name || null,
            address: seed.address || null,
            supervisor_id: seed.supervisor_id != null ? String(seed.supervisor_id) : null,
            is_active: true,
            source: 'seed',
          });
          if (!insErr) inserted++; else console.warn('[dataService] syncSeedLocations insert error:', insErr.message);
        } else if (row.source === 'seed' && !row.deleted_at) {
          const { error: updErr } = await supabase.from('fims_locations').update({
            data: seed,
            name: seed.name || null,
            address: seed.address || null,
            supervisor_id: seed.supervisor_id != null ? String(seed.supervisor_id) : null,
          }).eq('id', String(seed.id));
          if (!updErr) updated++; else console.warn('[dataService] syncSeedLocations update error:', updErr.message);
        } else {
          protectedCount++; // produção: nunca sobrescrever
        }
      }
      console.log(`[dataService] Seed sync: ${inserted} novos, ${updated} actualizados, ${protectedCount} protegidos`);
      return { success: true, inserted, updated, protectedCount };
    } catch (e) { console.error('[dataService] syncSeedLocations exception:', e); return { success: false, error: String(e?.message || e) }; }
  },

  // Bootstrap: se a BD ainda está vazia, sobe a lista local completa
  // (seed + clientes criados localmente ao longo do tempo).
  async ensureLocationsSeeded(localLocations, seedLocations) {
    try {
      const { data: existingRows, error } = await supabase.from('fims_locations').select('id');
      if (error) return { success: false, locations: [], error: error.message };
      if ((existingRows || []).length > 0) {
        const fetched = await this.fetchLocations();
        return { ...fetched, alreadySeeded: true };
      }
      const seedIds = new Set((seedLocations || []).map(l => String(l.id)));
      for (const loc of localLocations || []) {
        const { error: insErr } = await supabase.from('fims_locations').insert({
          id: String(loc.id),
          data: loc,
          name: loc.name || null,
          address: loc.address || null,
          supervisor_id: loc.supervisor_id != null ? String(loc.supervisor_id) : null,
          is_active: loc.is_active !== false,
          source: seedIds.has(String(loc.id)) ? 'seed' : 'app',
        });
        if (insErr) console.warn('[dataService] ensureLocationsSeeded insert error:', insErr.message);
      }
      const fetched = await this.fetchLocations();
      return { ...fetched, alreadySeeded: false };
    } catch (e) { console.error('[dataService] ensureLocationsSeeded exception:', e); return { success: false, locations: [], error: String(e?.message || e) }; }
  },

  subscribeToInspectionChanges(onChange) {
    console.log('[dataService] Setting up inspections real-time...');
    
    const channelName = `fims-inspections-${Date.now()}`;
    const channel = supabase.channel(channelName)
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'fims_inspections' 
      }, (payload) => {
        console.log('[dataService] Inspections event:', payload.eventType);
        
        if (payload.new) {
          const dataContent = payload.new.data || {};
          payload.new = {
            ...dataContent,
            id: payload.new.id,
            inspector_id: payload.new.inspector_id || dataContent.inspector_id,
            inspector_name: payload.new.inspector_name || dataContent.inspector_name,
            status: payload.new.status || dataContent.status,
            date: payload.new.date || dataContent.date,
            location_name: payload.new.location_name || dataContent.location_name,
            location_id: payload.new.location_id || dataContent.location_id,
            alert_level: payload.new.alert_level || dataContent.alert_level,
            type: payload.new.type || dataContent.type,
            items: dataContent.items || [],
            sections: dataContent.sections || [],
            photosByItem: dataContent.photosByItem || {},
            updated_at: payload.new.updated_at,
            created_at: payload.new.created_at
          };
        }
        if (payload.old) {
          const dataContent = payload.old.data || {};
          payload.old = {
            ...dataContent,
            id: payload.old.id,
            inspector_id: payload.old.inspector_id || dataContent.inspector_id
          };
        }
        onChange(payload);
      });
    
    channel.subscribe((status) => { 
      console.log('[dataService] Realtime status:', status); 
    });
    
    return () => { 
      console.log('[dataService] Unsubscribing'); 
      supabase.removeChannel(channel); 
    };
  },

  subscribeToLocationChanges(onChange) {
    console.log('[dataService] Setting up locations real-time...');
    const channelName = `fims-locations-${Date.now()}`;
    const channel = supabase.channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fims_locations' }, (payload) => {
        console.log('[dataService] Locations event:', payload.eventType);
        onChange(payload);
      })
      .subscribe((status) => { console.log('[dataService] Locations realtime status:', status); });
    return () => { console.log('[dataService] Unsubscribing from locations'); supabase.removeChannel(channel); };
  },

  async deleteAllInspections() {
    try {
      const { data: allIds } = await supabase
        .from('fims_inspections')
        .select('id')
        .limit(10000);
      
      if (allIds && allIds.length > 0) {
        const idsToDelete = allIds.map(row => row.id);
        
        const batchSize = 500;
        for (let i = 0; i < idsToDelete.length; i += batchSize) {
          const batch = idsToDelete.slice(i, i + batchSize);
          const { error } = await supabase
            .from('fims_inspections')
            .delete()
            .in('id', batch);
          
          if (error) {
            console.warn('[dataService] Erro ao deletar lote:', error.message);
          }
        }
      }
      
      console.log('[dataService] Todas as inspeções eliminadas do Supabase');
      return { success: true };
    } catch (error) {
      console.error('[dataService] Erro ao eliminar todas:', error);
      return { success: false, error: error.message };
    }
  },

  async deleteInspectionsBeforeDate(date) {
    try {
      const { count } = await supabase
        .from('fims_inspections')
        .select('*', { count: 'exact', head: true })
        .lt('date', date);
      
      if (count === 0) {
        return { success: true, deleted: 0, message: 'Nenhuma inspeção anterior a essa data' };
      }
      
      const { error } = await supabase
        .from('fims_inspections')
        .delete()
        .lt('date', date);
      
      if (error) throw error;
      
      console.log(`[dataService] Eliminadas ${count} inspeções anteriores a ${date}`);
      return { success: true, deleted: count };
    } catch (error) {
      console.error('[dataService] Erro ao eliminar por data:', error);
      return { success: false, error: error.message };
    }
  },

  async countInspections() {
    try {
      const { count, error } = await supabase
        .from('fims_inspections')
        .select('*', { count: 'exact', head: true });
      
      if (error) throw error;
      return { success: true, count: count || 0 };
    } catch (error) {
      return { success: false, count: 0, error: error.message };
    }
  },

  async fetchAuditLogs() {
    try {
      const { data, error } = await supabase
        .from('fims_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(500);

      if (error) {
        console.warn('[dataService] fetchAuditLogs error:', error.message);
        return { success: false, logs: [] };
      }

      const logs = (data || []).map(row => ({
        id: row.id || row.timestamp,
        timestamp: row.timestamp,
        user: row.user_name || row.user || 'Sistema',
        action: row.action || '',
        type: row.type || 'system',
        detail: row.detail || ''
      }));

      console.log(`[dataService] Fetched ${logs.length} audit logs from Supabase`);
      return { success: true, logs };
    } catch (error) {
      console.error('[dataService] fetchAuditLogs exception:', error);
      return { success: false, logs: [] };
    }
  },

  async saveAuditLog({ userId, userName, action, type, detail, id }) {
    try {
      // The fims_logs table has a TEXT 'id' column (NOT NULL, no default).
      // The Supabase JS client strips it from the insert URL's columns= list
      // (it detects primary keys), but the value IS sent in the request body.
      // Without id, the insert fails with 400 (null violates not-null constraint).
      const { error } = await supabase
        .from('fims_logs')
        .insert([{
          id: id || (Date.now() + Math.random().toString(36).slice(2)),
          user_id: userId,
          user_name: userName,
          action,
          type,
          detail,
          timestamp: new Date().toISOString()
        }]);

      if (error) {
        console.warn('[dataService] saveAuditLog error:', error.message);
        return false;
      }
      return true;
    } catch (error) {
      console.error('[dataService] saveAuditLog exception:', error);
      return false;
    }
  }
};
