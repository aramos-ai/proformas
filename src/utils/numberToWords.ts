import type { CurrencyCode } from '../shared/proforma.ts';

const UNIDADES = [
  '',
  'UN',
  'DOS',
  'TRES',
  'CUATRO',
  'CINCO',
  'SEIS',
  'SIETE',
  'OCHO',
  'NUEVE',
];

const ESPECIALES = [
  'DIEZ',
  'ONCE',
  'DOCE',
  'TRECE',
  'CATORCE',
  'QUINCE',
  'DIECISEIS',
  'DIECISIETE',
  'DIECIOCHO',
  'DIECINUEVE',
];

const VEINTIS = [
  'VEINTE',
  'VEINTIUN',
  'VEINTIDOS',
  'VEINTITRES',
  'VEINTICUATRO',
  'VEINTICINCO',
  'VEINTISEIS',
  'VEINTISIETE',
  'VEINTIOCHO',
  'VEINTINUEVE',
];

const DECENAS = [
  '',
  '',
  '',
  'TREINTA',
  'CUARENTA',
  'CINCUENTA',
  'SESENTA',
  'SETENTA',
  'OCHENTA',
  'NOVENTA',
];

const CENTENAS = [
  '',
  'CIENTO',
  'DOSCIENTOS',
  'TRESCIENTOS',
  'CUATROCIENTOS',
  'QUINIENTOS',
  'SEISCIENTOS',
  'SETECIENTOS',
  'OCHOCIENTOS',
  'NOVECIENTOS',
];

function convertirGrupo(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';

  const c = Math.floor(n / 100);
  const resto = n % 100;
  let texto = c > 0 ? CENTENAS[c] : '';

  if (resto > 0) {
    if (texto) texto += ' ';
    if (resto < 10) {
      texto += UNIDADES[resto];
    } else if (resto < 20) {
      texto += ESPECIALES[resto - 10];
    } else if (resto < 30) {
      texto += VEINTIS[resto - 20];
    } else {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      texto += DECENAS[d];
      if (u > 0) {
        texto += ` Y ${UNIDADES[u]}`;
      }
    }
  }
  return texto;
}

function convertirEntero(num: number): string {
  if (num === 0) return 'CERO';

  const millones = Math.floor(num / 1_000_000);
  const restoMillones = num % 1_000_000;
  const miles = Math.floor(restoMillones / 1000);
  const cientos = restoMillones % 1000;

  const partes: string[] = [];

  if (millones > 0) {
    if (millones === 1) {
      partes.push('UN MILLON');
    } else {
      partes.push(`${convertirGrupo(millones)} MILLONES`);
    }
  }

  if (miles > 0) {
    if (miles === 1) {
      partes.push('MIL');
    } else {
      partes.push(`${convertirGrupo(miles)} MIL`);
    }
  }

  if (cientos > 0) {
    partes.push(convertirGrupo(cientos));
  }

  return partes.join(' ').trim();
}

export function montoALetras(monto: number, moneda: CurrencyCode = 'L'): string {
  if (!Number.isFinite(monto) || monto <= 0) return '';

  const entero = Math.floor(monto);
  const centavos = Math.round((monto - entero) * 100);
  const centavosStr = String(centavos).padStart(2, '0');

  const nombreMoneda =
    moneda === '$'
      ? entero === 1
        ? 'DOLAR'
        : 'DOLARES'
      : entero === 1
        ? 'LEMPIRA'
        : 'LEMPIRAS';

  return `${convertirEntero(entero)} ${nombreMoneda} CON ${centavosStr}/100`;
}
