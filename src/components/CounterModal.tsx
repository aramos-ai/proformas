import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { formatCorrelativo, type CounterConfig } from '../shared/proforma.ts';

interface CounterModalProps {
  open: boolean;
  counter: CounterConfig;
  totalProformas: number;
  isAdmin: boolean;
  onClose: () => void;
  onSave: (next: CounterConfig) => Promise<{ ok: boolean; error?: string }>;
}

export function CounterModal({
  open,
  counter,
  totalProformas,
  isAdmin,
  onClose,
  onSave,
}: CounterModalProps) {
  const [prefix, setPrefix] = useState(counter.prefix);
  const [nextNumber, setNextNumber] = useState(counter.nextNumber);
  const [padding, setPadding] = useState(counter.padding);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setPrefix(counter.prefix);
    setNextNumber(counter.nextNumber);
    setPadding(counter.padding);
    setError('');
  }, [open, counter]);

  if (!open) return null;

  const preview = formatCorrelativo(
    prefix.trim().toUpperCase() || 'PLAM-',
    Math.max(1, Number(nextNumber) || 1),
    Math.min(8, Math.max(3, Number(padding) || 5))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    setError('');
    const result = await onSave({
      prefix: prefix.trim().toUpperCase() || 'PLAM-',
      nextNumber: Math.max(1, Math.floor(Number(nextNumber) || 1)),
      padding: Math.min(8, Math.max(3, Math.floor(Number(padding) || 5))),
    });
    setSaving(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.error || 'No se pudo actualizar el contador');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Contador de Correlativo Fijo
            </h2>
            <p className="text-xs text-slate-500">
              Numeración secuencial atómica en Firebase (+1 por cada proforma).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {!isAdmin && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Solo un administrador puede cambiar el prefijo o reiniciar el correlativo. El sistema incrementa automáticamente +1 al crear cada proforma.
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>Próximo N° Correlativo</span>
              <span className="font-mono font-semibold text-slate-900">
                {totalProformas} emitidas
              </span>
            </div>
            <p className="mt-1 font-mono text-lg font-bold text-slate-900">{preview}</p>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Prefijo
              </label>
              <input
                type="text"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                disabled={!isAdmin}
                maxLength={12}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase text-slate-900 outline-none focus:border-red-600 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Siguiente N°
              </label>
              <input
                type="number"
                min={1}
                value={nextNumber}
                onChange={(e) => setNextNumber(Number(e.target.value))}
                disabled={!isAdmin}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-red-600 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Dígitos
              </label>
              <input
                type="number"
                min={3}
                max={8}
                value={padding}
                onChange={(e) => setPadding(Number(e.target.value))}
                disabled={!isAdmin}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-red-600 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {isAdmin ? 'Cancelar' : 'Cerrar'}
            </button>
            {isAdmin && (
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? 'Guardando...' : 'Actualizar contador'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
