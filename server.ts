import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  createEmptyItem,
  DEFAULT_BRANDING,
  formatCorrelativo,
  getTodayFormatted,
  summarizeProforma,
  type AdvisorProfile,
  type BrandingSettings,
  type ClientWsMessage,
  type CounterConfig,
  type MachineCatalogItem,
  type PresenceUser,
  type ProformaDocument,
  type ProformaStatus,
  type SavedAdvisor,
  type ServerWsMessage,
} from './src/shared/proforma.ts';

interface DatabaseState {
  counter: CounterConfig;
  branding: BrandingSettings;
  machines: MachineCatalogItem[];
  advisors: SavedAdvisor[];
  proformas: Record<string, ProformaDocument>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'proformas-db.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function normalizeProforma(doc: Partial<ProformaDocument>): ProformaDocument {
  return {
    id: doc.id || '',
    correlativo: doc.correlativo || '',
    numeroSecuencia: doc.numeroSecuencia || 1,
    fecha: doc.fecha || getTodayFormatted(),
    estado: doc.estado || 'borrador',
    asesorNombre: doc.asesorNombre || '',
    asesorCargo: doc.asesorCargo || 'Asesor Comercial',
    asesorCorreo: doc.asesorCorreo || '',
    asesorTelefono: doc.asesorTelefono || '',
    asesorFirmaDataUrl: doc.asesorFirmaDataUrl || '',
    mostrarSelloEmpresa: doc.mostrarSelloEmpresa ?? true,
    aceptadaPor: doc.aceptadaPor || '',
    logoDataUrl: doc.logoDataUrl || '',
    selloDataUrl: doc.selloDataUrl || '',
    bannerInferiorDataUrl: doc.bannerInferiorDataUrl || '',
    empresaNombre: doc.empresaNombre || DEFAULT_BRANDING.empresaNombre,
    marcaComercial: doc.marcaComercial || DEFAULT_BRANDING.marcaComercial,
    empresaRtn: doc.empresaRtn || DEFAULT_BRANDING.empresaRtn,
    empresaDireccion: doc.empresaDireccion || DEFAULT_BRANDING.empresaDireccion,
    empresaWeb: doc.empresaWeb || DEFAULT_BRANDING.empresaWeb,
    clienteNombre: doc.clienteNombre || '',
    clienteRtn: doc.clienteRtn || '',
    clienteDireccion: doc.clienteDireccion || '',
    ordenCompraExenta: doc.ordenCompraExenta || '',
    constanciaRegistroExonerada: doc.constanciaRegistroExonerada || '',
    registroSag: doc.registroSag || '',
    items: (doc.items || []).map((item) => ({
      ...createEmptyItem(item.id || `item-${Date.now()}`),
      ...item,
      color: item.color || '',
    })),
    moneda: doc.moneda || 'L',
    tasaCambio: doc.tasaCambio || '',
    descuentoRebaja: Number(doc.descuentoRebaja) || 0,
    prima: Number(doc.prima) || 0,
    primaModo: doc.primaModo || 'monto',
    primaPorcentaje: Number(doc.primaPorcentaje) || 0,
    observaciones: doc.observaciones || '',
    sonManual: doc.sonManual || '',
    notaPie: doc.notaPie ?? DEFAULT_BRANDING.notaPie,
    createdAt: doc.createdAt || new Date().toISOString(),
    updatedAt: doc.updatedAt || new Date().toISOString(),
    createdBy: doc.createdBy || 'Asesor',
    lastUpdatedBy: doc.lastUpdatedBy || 'Asesor',
  };
}

function loadDatabase(): DatabaseState {
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) {
    const initial: DatabaseState = {
      counter: {
        prefix: 'PLAM-',
        nextNumber: 1,
        padding: 5,
      },
      branding: { ...DEFAULT_BRANDING },
      machines: [],
      advisors: [],
      proformas: {},
    };
    saveDatabaseSync(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    const normalizedProformas: Record<string, ProformaDocument> = {};
    for (const [k, v] of Object.entries(parsed.proformas ?? {})) {
      normalizedProformas[k] = normalizeProforma(v);
    }
    return {
      counter: parsed.counter ?? { prefix: 'PLAM-', nextNumber: 1, padding: 5 },
      branding: { ...DEFAULT_BRANDING, ...(parsed.branding ?? {}) },
      machines: Array.isArray(parsed.machines) ? parsed.machines : [],
      advisors: Array.isArray(parsed.advisors) ? parsed.advisors : [],
      proformas: normalizedProformas,
    };
  } catch {
    return {
      counter: { prefix: 'PLAM-', nextNumber: 1, padding: 5 },
      branding: { ...DEFAULT_BRANDING },
      machines: [],
      advisors: [],
      proformas: {},
    };
  }
}

let saveTimer: NodeJS.Timeout | null = null;

function saveDatabaseSync(state: DatabaseState) {
  ensureDataDir();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

function scheduleSave(state: DatabaseState) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveDatabaseSync(state);
    saveTimer = null;
  }, 150);
}

const db: DatabaseState = loadDatabase();

interface ClientMeta {
  ws: WebSocket;
  room: string;
  user: PresenceUser | null;
}

const clients = new Map<WebSocket, ClientMeta>();
const rooms = new Map<string, Set<WebSocket>>();

function joinRoom(ws: WebSocket, room: string, user: AdvisorProfile | null) {
  const prev = clients.get(ws);
  if (prev && prev.room) {
    const prevSet = rooms.get(prev.room);
    if (prevSet) {
      prevSet.delete(ws);
      if (prevSet.size === 0) rooms.delete(prev.room);
    }
    if (prev.room !== 'directory') {
      broadcastPresence(prev.room);
    }
  }

  let set = rooms.get(room);
  if (!set) {
    set = new Set();
    rooms.set(room, set);
  }
  set.add(ws);

  const presenceUser: PresenceUser | null = user
    ? {
        sessionId: user.sessionId,
        nombre: user.nombre || 'Asesor sin nombre',
        cargo: user.cargo || 'Asesor Comercial',
        correo: user.correo || '',
        color: user.color || '#dc2626',
        editingField: null,
        joinedAt: new Date().toISOString(),
      }
    : null;

  clients.set(ws, { ws, room, user: presenceUser });
}

function getRoomPresence(room: string): PresenceUser[] {
  const set = rooms.get(room);
  if (!set) return [];
  const bySession = new Map<string, PresenceUser>();
  for (const sock of set) {
    const meta = clients.get(sock);
    if (meta?.user) {
      bySession.set(meta.user.sessionId, meta.user);
    }
  }
  return Array.from(bySession.values());
}

function sendJson(ws: WebSocket, msg: ServerWsMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastToRoom(room: string, msg: ServerWsMessage, excludeWs?: WebSocket) {
  const set = rooms.get(room);
  if (!set) return;
  const payload = JSON.stringify(msg);
  for (const sock of set) {
    if (sock !== excludeWs && sock.readyState === WebSocket.OPEN) {
      sock.send(payload);
    }
  }
}

function broadcastAll(msg: ServerWsMessage) {
  const payload = JSON.stringify(msg);
  for (const [sock] of clients) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(payload);
    }
  }
}

function broadcastPresence(room: string) {
  if (room === 'directory') return;
  broadcastToRoom(room, {
    type: 'presence:sync',
    room,
    presence: getRoomPresence(room),
  });
}

function getSortedSummaries(query?: string, estado?: string) {
  const all = Object.values(db.proformas).sort((a, b) => b.numeroSecuencia - a.numeroSecuencia);
  const q = (query || '').trim().toLowerCase();
  const est = (estado || '').trim().toLowerCase();

  return all
    .filter((doc) => {
      if (est && est !== 'todas' && doc.estado !== est) return false;
      if (!q) return true;
      const haystack = [
        doc.correlativo,
        doc.clienteNombre,
        doc.clienteRtn,
        doc.asesorNombre,
        doc.fecha,
        ...doc.items.map((i) => `${i.descripcion} ${i.modelo} ${i.serie} ${i.marca} ${i.chassis}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    })
    .map(summarizeProforma);
}

function findProforma(idOrCorrelativo: string): ProformaDocument | undefined {
  if (db.proformas[idOrCorrelativo]) return db.proformas[idOrCorrelativo];
  const upper = idOrCorrelativo.toUpperCase();
  return Object.values(db.proformas).find(
    (p) => p.id.toUpperCase() === upper || p.correlativo.toUpperCase() === upper
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      count: Object.keys(db.proformas).length,
      machinesCount: db.machines.length,
    });
  });

  app.get('/api/legacy-export', (_req, res) => {
    res.json({
      counter: db.counter,
      branding: db.branding,
      machines: db.machines,
      advisors: db.advisors,
      proformas: Object.values(db.proformas),
    });
  });

  app.get('/api/settings', (_req, res) => {
    res.json({
      branding: db.branding,
      machines: db.machines,
      advisors: db.advisors,
      counter: db.counter,
    });
  });

  app.get('/api/advisors', (_req, res) => {
    res.json({ advisors: db.advisors });
  });

  app.put('/api/advisors', (req, res) => {
    const incoming = req.body as Partial<SavedAdvisor>;
    const nombre = String(incoming.nombre || '').trim();
    if (!nombre) {
      res.status(400).json({ error: 'El nombre del asesor es requerido.' });
      return;
    }

    const id =
      String(incoming.id || '').trim() ||
      `adv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const record: SavedAdvisor = {
      id,
      nombre,
      cargo: String(incoming.cargo || 'Asesor Comercial').trim() || 'Asesor Comercial',
      correo: String(incoming.correo || '').trim(),
      telefono: String(incoming.telefono || '').trim(),
      firmaDataUrl: String(incoming.firmaDataUrl || ''),
      color: String(incoming.color || '#dc2626'),
      updatedAt: new Date().toISOString(),
    };

    const idx = db.advisors.findIndex((a) => a.id === id);
    if (idx === -1) {
      db.advisors.push(record);
    } else {
      db.advisors[idx] = record;
    }

    saveDatabaseSync(db);
    broadcastAll({
      type: 'advisors:updated',
      advisors: db.advisors,
    });
    res.json({ advisor: record, advisors: db.advisors });
  });

  app.delete('/api/advisors/:id', (req, res) => {
    const id = req.params.id;
    db.advisors = db.advisors.filter((a) => a.id !== id);
    saveDatabaseSync(db);
    broadcastAll({
      type: 'advisors:updated',
      advisors: db.advisors,
    });
    res.json({ ok: true, advisors: db.advisors });
  });

  app.put('/api/branding', (req, res) => {
    const incoming = req.body as Partial<BrandingSettings>;
    db.branding = {
      ...db.branding,
      ...incoming,
    };
    saveDatabaseSync(db);
    broadcastAll({
      type: 'branding:updated',
      branding: db.branding,
    });
    res.json(db.branding);
  });

  app.put('/api/machines', (req, res) => {
    const { machines, mode } = req.body as {
      machines?: MachineCatalogItem[];
      mode?: 'replace' | 'append';
    };
    if (!Array.isArray(machines)) {
      res.status(400).json({ error: 'Formato inválido de catálogo de máquinas' });
      return;
    }

    const sanitized: MachineCatalogItem[] = machines.map((m, idx) => ({
      id: m.id || `mac-${Date.now()}-${idx}`,
      equipo: String(m.equipo || '').trim(),
      modelo: String(m.modelo || '').trim(),
      anio: String(m.anio || '').trim(),
      marca: String(m.marca || '').trim(),
      estadoEquipo: String(m.estadoEquipo || '').trim(),
      serie: String(m.serie || '').trim(),
      motor: String(m.motor || '').trim(),
      chassis: String(m.chassis || '').trim(),
      color: String(m.color || '').trim(),
      descripcion: String(m.descripcion || '').trim(),
      precioUnitario: Number(m.precioUnitario) || 0,
    }));

    if (mode === 'append') {
      const existingByKey = new Map<string, MachineCatalogItem>();
      for (const item of db.machines) {
        const key = `${item.modelo.toLowerCase()}::${item.serie.toLowerCase()}`;
        existingByKey.set(key, item);
      }
      for (const item of sanitized) {
        const key = `${item.modelo.toLowerCase()}::${item.serie.toLowerCase()}`;
        existingByKey.set(key, item);
      }
      db.machines = Array.from(existingByKey.values());
    } else {
      db.machines = sanitized;
    }

    saveDatabaseSync(db);
    broadcastAll({
      type: 'machines:updated',
      machines: db.machines,
    });
    res.json({ ok: true, count: db.machines.length, machines: db.machines });
  });

  app.delete('/api/machines', (_req, res) => {
    db.machines = [];
    saveDatabaseSync(db);
    broadcastAll({
      type: 'machines:updated',
      machines: db.machines,
    });
    res.json({ ok: true, count: 0 });
  });

  app.get('/api/counter', (_req, res) => {
    res.json({
      ...db.counter,
      totalProformas: Object.keys(db.proformas).length,
    });
  });

  app.patch('/api/counter', (req, res) => {
    const { prefix, nextNumber, padding } = req.body as Partial<CounterConfig>;
    if (typeof prefix === 'string' && prefix.trim().length > 0 && prefix.length <= 16) {
      db.counter.prefix = prefix.trim().toUpperCase();
    }
    if (typeof padding === 'number' && Number.isInteger(padding) && padding >= 3 && padding <= 8) {
      db.counter.padding = padding;
    }
    if (typeof nextNumber === 'number' && Number.isInteger(nextNumber) && nextNumber >= 1) {
      const candidate = formatCorrelativo(db.counter.prefix, nextNumber, db.counter.padding);
      if (findProforma(candidate)) {
        res.status(409).json({
          error: `El correlativo ${candidate} ya existe. Elige un número mayor disponible.`,
        });
        return;
      }
      db.counter.nextNumber = nextNumber;
    }
    saveDatabaseSync(db);
    broadcastToRoom('directory', {
      type: 'counter:updated',
      counter: db.counter,
    });
    res.json({
      ...db.counter,
      totalProformas: Object.keys(db.proformas).length,
    });
  });

  app.get('/api/proformas', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const estado = typeof req.query.estado === 'string' ? req.query.estado : '';
    res.json({
      proformas: getSortedSummaries(q, estado),
      counter: db.counter,
    });
  });

  app.post('/api/proformas', (req, res) => {
    const advisor = (req.body?.advisor || {}) as Partial<AdvisorProfile>;

    let seq = db.counter.nextNumber;
    let correlativo = formatCorrelativo(db.counter.prefix, seq, db.counter.padding);
    while (db.proformas[correlativo]) {
      seq += 1;
      correlativo = formatCorrelativo(db.counter.prefix, seq, db.counter.padding);
    }
    db.counter.nextNumber = seq + 1;

    const now = new Date().toISOString();
    const doc: ProformaDocument = {
      id: correlativo,
      correlativo,
      numeroSecuencia: seq,
      fecha: getTodayFormatted(),
      estado: 'borrador',

      asesorNombre: advisor.nombre || '',
      asesorCargo: advisor.cargo || 'Asesor Comercial',
      asesorCorreo: advisor.correo || '',
      asesorTelefono: advisor.telefono || '',
      asesorFirmaDataUrl:
        (advisor.cargo || '').trim().toLowerCase() === 'gerencia'
          ? ''
          : advisor.firmaDataUrl || '',
      mostrarSelloEmpresa: true,
      aceptadaPor: '',

      logoDataUrl: '',
      selloDataUrl: '',
      bannerInferiorDataUrl: '',
      empresaNombre: db.branding.empresaNombre,
      marcaComercial: db.branding.marcaComercial,
      empresaRtn: db.branding.empresaRtn,
      empresaDireccion: db.branding.empresaDireccion,
      empresaWeb: db.branding.empresaWeb,

      clienteNombre: '',
      clienteRtn: '',
      clienteDireccion: '',
      ordenCompraExenta: '',
      constanciaRegistroExonerada: '',
      registroSag: '',

      items: [createEmptyItem(`item-${Date.now()}`)],

      moneda: 'L',
      tasaCambio: '',
      descuentoRebaja: 0,
      prima: 0,
      primaModo: 'monto',
      primaPorcentaje: 0,
      observaciones: '',
      sonManual: '',
      notaPie: db.branding.notaPie,

      createdAt: now,
      updatedAt: now,
      createdBy: advisor.nombre || 'Asesor',
      lastUpdatedBy: advisor.nombre || 'Asesor',
    };

    db.proformas[doc.id] = doc;
    saveDatabaseSync(db);

    const summary = summarizeProforma(doc);
    broadcastToRoom('directory', {
      type: 'directory:created',
      proforma: summary,
      counter: db.counter,
    });

    res.status(201).json(doc);
  });

  app.get('/api/proformas/:id', (req, res) => {
    const doc = findProforma(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Proforma no encontrada' });
      return;
    }
    res.json(doc);
  });

  app.patch('/api/proformas/:id/status', (req, res) => {
    const doc = findProforma(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Proforma no encontrada' });
      return;
    }
    const { estado, updatedBy } = req.body as { estado: ProformaStatus; updatedBy?: string };
    const valid: ProformaStatus[] = ['borrador', 'emitida', 'aceptada', 'anulada'];
    if (!valid.includes(estado)) {
      res.status(400).json({ error: 'Estado inválido' });
      return;
    }
    doc.estado = estado;
    doc.updatedAt = new Date().toISOString();
    if (updatedBy) doc.lastUpdatedBy = updatedBy;
    saveDatabaseSync(db);

    broadcastToRoom(doc.id, {
      type: 'proforma:patched',
      proformaId: doc.id,
      patch: { estado },
      updatedAt: doc.updatedAt,
      lastUpdatedBy: doc.lastUpdatedBy,
      senderSessionId: 'server-rest',
    });
    broadcastToRoom('directory', {
      type: 'directory:updated',
      proforma: summarizeProforma(doc),
    });

    res.json(doc);
  });

  app.delete('/api/proformas/:id', (req, res) => {
    const doc = findProforma(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Proforma no encontrada' });
      return;
    }
    delete db.proformas[doc.id];
    saveDatabaseSync(db);

    broadcastToRoom('directory', {
      type: 'directory:deleted',
      proformaId: doc.id,
    });
    res.json({ ok: true, id: doc.id });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientWsMessage;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        joinRoom(ws, msg.room, msg.user);
        sendJson(ws, {
          type: 'settings:sync',
          branding: db.branding,
          machines: db.machines,
          advisors: db.advisors,
        });

        if (msg.room === 'directory') {
          sendJson(ws, {
            type: 'directory:sync',
            proformas: getSortedSummaries(),
            counter: db.counter,
          });
        } else {
          const doc = findProforma(msg.room);
          if (!doc) {
            sendJson(ws, { type: 'proforma:not_found', proformaId: msg.room });
          } else {
            if (doc.id !== msg.room) {
              joinRoom(ws, doc.id, msg.user);
            }
            sendJson(ws, {
              type: 'proforma:full_sync',
              proforma: doc,
              presence: getRoomPresence(doc.id),
            });
            broadcastPresence(doc.id);
          }
        }
        return;
      }

      if (msg.type === 'presence:update_user') {
        const meta = clients.get(ws);
        if (meta) {
          meta.user = {
            sessionId: msg.user.sessionId,
            nombre: msg.user.nombre || 'Asesor sin nombre',
            cargo: msg.user.cargo || 'Asesor Comercial',
            correo: msg.user.correo || '',
            color: msg.user.color || '#dc2626',
            editingField: meta.user?.editingField ?? null,
            joinedAt: meta.user?.joinedAt ?? new Date().toISOString(),
          };
          broadcastPresence(meta.room);
        }
        return;
      }

      if (msg.type === 'presence:editing_field') {
        const meta = clients.get(ws);
        if (meta && meta.user && meta.room === msg.room) {
          meta.user.editingField = msg.field;
          broadcastPresence(meta.room);
        }
        return;
      }

      if (msg.type === 'proforma:patch') {
        const doc = findProforma(msg.proformaId);
        if (!doc) return;

        const safePatch = { ...msg.patch };
        delete (safePatch as Record<string, unknown>).id;
        delete (safePatch as Record<string, unknown>).correlativo;
        delete (safePatch as Record<string, unknown>).numeroSecuencia;
        delete (safePatch as Record<string, unknown>).createdAt;

        Object.assign(doc, safePatch);
        doc.updatedAt = new Date().toISOString();
        doc.lastUpdatedBy = msg.updatedBy || doc.lastUpdatedBy;
        scheduleSave(db);

        broadcastToRoom(
          doc.id,
          {
            type: 'proforma:patched',
            proformaId: doc.id,
            patch: safePatch,
            updatedAt: doc.updatedAt,
            lastUpdatedBy: doc.lastUpdatedBy,
            senderSessionId: msg.senderSessionId,
          },
          ws
        );
        broadcastToRoom('directory', {
          type: 'directory:updated',
          proforma: summarizeProforma(doc),
        });
        return;
      }

      if (msg.type === 'proforma:item_add') {
        const doc = findProforma(msg.proformaId);
        if (!doc) return;
        if (doc.items.some((i) => i.id === msg.item.id)) return;
        doc.items.push(msg.item);
        doc.updatedAt = new Date().toISOString();
        doc.lastUpdatedBy = msg.updatedBy || doc.lastUpdatedBy;
        scheduleSave(db);

        broadcastToRoom(
          doc.id,
          {
            type: 'proforma:item_added',
            proformaId: doc.id,
            item: msg.item,
            updatedAt: doc.updatedAt,
            lastUpdatedBy: doc.lastUpdatedBy,
            senderSessionId: msg.senderSessionId,
          },
          ws
        );
        broadcastToRoom('directory', {
          type: 'directory:updated',
          proforma: summarizeProforma(doc),
        });
        return;
      }

      if (msg.type === 'proforma:item_update') {
        const doc = findProforma(msg.proformaId);
        if (!doc) return;
        const target = doc.items.find((i) => i.id === msg.itemId);
        if (!target) return;
        Object.assign(target, msg.patch);
        doc.updatedAt = new Date().toISOString();
        doc.lastUpdatedBy = msg.updatedBy || doc.lastUpdatedBy;
        scheduleSave(db);

        broadcastToRoom(
          doc.id,
          {
            type: 'proforma:item_updated',
            proformaId: doc.id,
            itemId: msg.itemId,
            patch: msg.patch,
            updatedAt: doc.updatedAt,
            lastUpdatedBy: doc.lastUpdatedBy,
            senderSessionId: msg.senderSessionId,
          },
          ws
        );
        broadcastToRoom('directory', {
          type: 'directory:updated',
          proforma: summarizeProforma(doc),
        });
        return;
      }

      if (msg.type === 'proforma:item_delete') {
        const doc = findProforma(msg.proformaId);
        if (!doc) return;
        const idx = doc.items.findIndex((i) => i.id === msg.itemId);
        if (idx === -1) return;
        doc.items.splice(idx, 1);
        doc.updatedAt = new Date().toISOString();
        doc.lastUpdatedBy = msg.updatedBy || doc.lastUpdatedBy;
        scheduleSave(db);

        broadcastToRoom(
          doc.id,
          {
            type: 'proforma:item_deleted',
            proformaId: doc.id,
            itemId: msg.itemId,
            updatedAt: doc.updatedAt,
            lastUpdatedBy: doc.lastUpdatedBy,
            senderSessionId: msg.senderSessionId,
          },
          ws
        );
        broadcastToRoom('directory', {
          type: 'directory:updated',
          proforma: summarizeProforma(doc),
        });
      }
    });

    ws.on('close', () => {
      const meta = clients.get(ws);
      if (meta) {
        const set = rooms.get(meta.room);
        if (set) {
          set.delete(ws);
          if (set.size === 0) rooms.delete(meta.room);
        }
        clients.delete(ws);
        if (meta.room !== 'directory') {
          broadcastPresence(meta.room);
        }
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
