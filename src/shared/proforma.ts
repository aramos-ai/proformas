export type TaxCategory = '15' | '18' | 'exento' | 'exonerado';
export type CurrencyCode = 'L' | '$';
export type ProformaStatus = 'borrador' | 'emitida' | 'aceptada' | 'anulada';
export type PrimaMode = 'monto' | 'porcentaje';

export interface UserPermissions {
  verDirectorio: boolean;
  verTodasProformas: boolean;
  crearProforma: boolean;
  editarProforma: boolean;
  eliminarProforma: boolean;
  exportarPdf: boolean;
  verAjustesAsesores: boolean;
  verAjustesMarca: boolean;
  verCatalogoExcel: boolean;
  verContador: boolean;
}

export const FULL_PERMISSIONS: UserPermissions = {
  verDirectorio: true,
  verTodasProformas: true,
  crearProforma: true,
  editarProforma: true,
  eliminarProforma: true,
  exportarPdf: true,
  verAjustesAsesores: true,
  verAjustesMarca: true,
  verCatalogoExcel: true,
  verContador: true,
};

export const DEFAULT_ADVISOR_PERMISSIONS: UserPermissions = {
  verDirectorio: true,
  verTodasProformas: true,
  crearProforma: true,
  editarProforma: true,
  eliminarProforma: false,
  exportarPdf: true,
  verAjustesAsesores: true,
  verAjustesMarca: false,
  verCatalogoExcel: false,
  verContador: false,
};

export const READONLY_PERMISSIONS: UserPermissions = {
  verDirectorio: true,
  verTodasProformas: false,
  crearProforma: false,
  editarProforma: false,
  eliminarProforma: false,
  exportarPdf: true,
  verAjustesAsesores: false,
  verAjustesMarca: false,
  verCatalogoExcel: false,
  verContador: false,
};

export interface ProformaItem {
  id: string;
  cantidad: number;
  descripcion: string;
  subtituloSeparador: string;
  equipo: string;
  modelo: string;
  anio: string;
  marca: string;
  estadoEquipo: string;
  serie: string;
  motor: string;
  chassis: string;
  color: string;
  especificacionesExtra: string;
  precioUnitario: number;
  aplicaIsv: TaxCategory;
}

export interface MachineCatalogItem {
  id: string;
  equipo: string;
  modelo: string;
  anio: string;
  marca: string;
  estadoEquipo: string;
  serie: string;
  motor: string;
  chassis: string;
  color: string;
  descripcion?: string;
  precioUnitario?: number;
}

export interface BrandingSettings {
  logoDataUrl: string;
  selloDataUrl: string;
  bannerInferiorDataUrl: string;
  empresaNombre: string;
  marcaComercial: string;
  empresaRtn: string;
  empresaDireccion: string;
  empresaWeb: string;
  notaPie: string;
}

export interface AdvisorProfile {
  sessionId: string;
  savedAdvisorId?: string;
  nombre: string;
  cargo: string;
  correo: string;
  telefono: string;
  firmaDataUrl: string;
  color: string;
}

export interface SavedAdvisor {
  id: string;
  nombre: string;
  cargo: string;
  correo: string;
  telefono: string;
  firmaDataUrl: string;
  color: string;
  updatedAt: string;
}

export interface ProformaDocument {
  id: string;
  correlativo: string;
  numeroSecuencia: number;
  fecha: string;
  estado: ProformaStatus;

  // Datos del asesor / gerencia
  asesorNombre: string;
  asesorCargo: string;
  asesorCorreo: string;
  asesorTelefono: string;
  asesorFirmaDataUrl: string;
  mostrarSelloEmpresa: boolean;
  aceptadaPor: string;

  // Datos e imágenes de cabecera institucional
  logoDataUrl: string;
  selloDataUrl: string;
  bannerInferiorDataUrl: string;
  empresaNombre: string;
  marcaComercial: string;
  empresaRtn: string;
  empresaDireccion: string;
  empresaWeb: string;

  // Datos del cliente
  clienteNombre: string;
  clienteRtn: string;
  clienteDireccion: string;
  ordenCompraExenta: string;
  constanciaRegistroExonerada: string;
  registroSag: string;

  // Líneas de detalle
  items: ProformaItem[];

  // Totales y notas
  moneda: CurrencyCode;
  tasaCambio: string;
  descuentoRebaja: number;
  prima: number;
  primaModo: PrimaMode;
  primaPorcentaje: number;
  observaciones: string;
  sonManual: string;
  notaPie: string;

  // Trazabilidad colaborativa
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  lastUpdatedBy: string;
}

export interface ProformaSummary {
  id: string;
  correlativo: string;
  numeroSecuencia: number;
  fecha: string;
  estado: ProformaStatus;
  clienteNombre: string;
  clienteRtn: string;
  asesorNombre: string;
  moneda: CurrencyCode;
  desembolso: number;
  itemsCount: number;
  primerItem: string;
  updatedAt: string;
  lastUpdatedBy: string;
}

export interface CounterConfig {
  prefix: string;
  nextNumber: number;
  padding: number;
}

export interface PresenceUser {
  sessionId: string;
  nombre: string;
  cargo: string;
  correo: string;
  color: string;
  editingField?: string | null;
  joinedAt: string;
}

export interface ProformaTotals {
  importeGravado15: number;
  importeGravado18: number;
  importeGravado: number;
  importeExonerado: number;
  importeExento: number;
  descuentoRebaja: number;
  isv15: number;
  isv18: number;
  impuestoTotal: number;
  prima: number;
  totalFacturado: number;
  desembolso: number;
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function calculateProformaTotals(doc: ProformaDocument): ProformaTotals {
  let gravado15 = 0;
  let gravado18 = 0;
  let exonerado = 0;
  let exento = 0;

  for (const item of doc.items) {
    const qty = Number(item.cantidad) || 0;
    const price = Number(item.precioUnitario) || 0;
    const lineTotal = round2(qty * price);

    if (item.aplicaIsv === '15') {
      gravado15 = round2(gravado15 + lineTotal);
    } else if (item.aplicaIsv === '18') {
      gravado18 = round2(gravado18 + lineTotal);
    } else if (item.aplicaIsv === 'exonerado') {
      exonerado = round2(exonerado + lineTotal);
    } else {
      exento = round2(exento + lineTotal);
    }
  }

  const importeGravado = round2(gravado15 + gravado18);
  const descuento = 0;
  const gravado15Neto = gravado15;
  const gravado18Neto = gravado18;

  const isv15 = round2(gravado15Neto * 0.15);
  const isv18 = round2(gravado18Neto * 0.18);
  const impuestoTotal = round2(isv15 + isv18);

  const subtotalBruto = round2(importeGravado + exonerado + exento);
  const totalFacturado = Math.max(0, round2(subtotalBruto - descuento + impuestoTotal));

  let prima = 0;
  if (doc.primaModo === 'porcentaje') {
    const pct = Math.max(0, Number(doc.primaPorcentaje) || 0);
    prima = Math.min(totalFacturado, round2(totalFacturado * (pct / 100)));
  } else {
    prima = Math.max(0, round2(Number(doc.prima) || 0));
  }

  const desembolso = Math.max(0, round2(totalFacturado - prima));

  return {
    importeGravado15: gravado15,
    importeGravado18: gravado18,
    importeGravado,
    importeExonerado: exonerado,
    importeExento: exento,
    descuentoRebaja: descuento,
    isv15,
    isv18,
    impuestoTotal,
    prima,
    totalFacturado,
    desembolso,
  };
}

export function formatMoney(value: number, currency: CurrencyCode = 'L', blankIfZero = false): string {
  const num = Number(value) || 0;
  if (blankIfZero && num === 0) return '';
  const formatted = num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency}${formatted}`;
}

export function formatCorrelativo(prefix: string, seq: number, padding: number): string {
  return `${prefix}${String(seq).padStart(padding, '0')}`;
}

export function getTodayFormatted(): string {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function createEmptyItem(id: string): ProformaItem {
  return {
    id,
    cantidad: 1,
    descripcion: '',
    subtituloSeparador: '',
    equipo: '',
    modelo: '',
    anio: '',
    marca: '',
    estadoEquipo: '',
    serie: '',
    motor: '',
    chassis: '',
    color: '',
    especificacionesExtra: '',
    precioUnitario: 0,
    aplicaIsv: '15',
  };
}

export function summarizeProforma(doc: ProformaDocument): ProformaSummary {
  const totals = calculateProformaTotals(doc);
  return {
    id: doc.id,
    correlativo: doc.correlativo,
    numeroSecuencia: doc.numeroSecuencia,
    fecha: doc.fecha,
    estado: doc.estado,
    clienteNombre: doc.clienteNombre,
    clienteRtn: doc.clienteRtn,
    asesorNombre: doc.asesorNombre,
    moneda: doc.moneda,
    desembolso: totals.desembolso,
    itemsCount: doc.items.length,
    primerItem: doc.items[0]?.descripcion || '',
    updatedAt: doc.updatedAt,
    lastUpdatedBy: doc.lastUpdatedBy,
  };
}

export const DEFAULT_BRANDING: BrandingSettings = {
  logoDataUrl: '',
  selloDataUrl: '',
  bannerInferiorDataUrl: '',
  empresaNombre: 'DISTRIBUIDORA PLATINO SA DE CV',
  marcaComercial: 'Platino Motors',
  empresaRtn: '05019021272375',
  empresaDireccion:
    'Bulevar del Este, Salida a La Lima, contiguo a Maderera Noriega, San Pedro Sula',
  empresaWeb: 'www.platino.hn',
  notaPie:
    '***Distribuidora Platino se reserva el derecho a realizar cambio de precios sin previo aviso ***',
};

export type ClientWsMessage =
  | {
      type: 'join';
      room: string;
      user: AdvisorProfile;
    }
  | {
      type: 'presence:update_user';
      room: string;
      user: AdvisorProfile;
    }
  | {
      type: 'presence:editing_field';
      room: string;
      sessionId: string;
      field: string | null;
    }
  | {
      type: 'proforma:patch';
      proformaId: string;
      patch: Partial<ProformaDocument>;
      updatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'proforma:item_add';
      proformaId: string;
      item: ProformaItem;
      updatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'proforma:item_update';
      proformaId: string;
      itemId: string;
      patch: Partial<ProformaItem>;
      updatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'proforma:item_delete';
      proformaId: string;
      itemId: string;
      updatedBy: string;
      senderSessionId: string;
    };

export type ServerWsMessage =
  | {
      type: 'settings:sync';
      branding: BrandingSettings;
      machines: MachineCatalogItem[];
      advisors: SavedAdvisor[];
    }
  | {
      type: 'branding:updated';
      branding: BrandingSettings;
    }
  | {
      type: 'machines:updated';
      machines: MachineCatalogItem[];
    }
  | {
      type: 'advisors:updated';
      advisors: SavedAdvisor[];
    }
  | {
      type: 'proforma:full_sync';
      proforma: ProformaDocument;
      presence: PresenceUser[];
    }
  | {
      type: 'proforma:not_found';
      proformaId: string;
    }
  | {
      type: 'proforma:patched';
      proformaId: string;
      patch: Partial<ProformaDocument>;
      updatedAt: string;
      lastUpdatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'proforma:item_added';
      proformaId: string;
      item: ProformaItem;
      updatedAt: string;
      lastUpdatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'proforma:item_updated';
      proformaId: string;
      itemId: string;
      patch: Partial<ProformaItem>;
      updatedAt: string;
      lastUpdatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'proforma:item_deleted';
      proformaId: string;
      itemId: string;
      updatedAt: string;
      lastUpdatedBy: string;
      senderSessionId: string;
    }
  | {
      type: 'presence:sync';
      room: string;
      presence: PresenceUser[];
    }
  | {
      type: 'directory:sync';
      proformas: ProformaSummary[];
      counter: CounterConfig;
    }
  | {
      type: 'directory:created';
      proforma: ProformaSummary;
      counter: CounterConfig;
    }
  | {
      type: 'directory:updated';
      proforma: ProformaSummary;
    }
  | {
      type: 'directory:deleted';
      proformaId: string;
    }
  | {
      type: 'counter:updated';
      counter: CounterConfig;
    };
