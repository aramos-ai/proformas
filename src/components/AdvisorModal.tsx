import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Upload, X } from 'lucide-react';
import type { AdvisorProfile, SavedAdvisor } from '../shared/proforma.ts';
import {
  drawImageContainInCanvas,
  normalizeSignatureDataUrl,
} from '../utils/signatureUtils.ts';
import { compressImageDataUrl } from '../utils/imageCompression.ts';

interface AdvisorModalProps {
  open: boolean;
  initialProfile: AdvisorProfile;
  savedAdvisors?: SavedAdvisor[];
  isAdmin?: boolean;
  requireName?: boolean;
  onClose: () => void;
  onSave: (profile: AdvisorProfile, applyToCurrentProforma: boolean) => void;
  hasActiveProforma: boolean;
}

const PRESET_COLORS = ['#dc2626', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0f172a'];

export function AdvisorModal({
  open,
  initialProfile,
  savedAdvisors = [],
  isAdmin = false,
  requireName = false,
  onClose,
  onSave,
  hasActiveProforma,
}: AdvisorModalProps) {
  const [savedAdvisorId, setSavedAdvisorId] = useState(initialProfile.savedAdvisorId || '');
  const [nombre, setNombre] = useState(initialProfile.nombre);
  const [cargo, setCargo] = useState(initialProfile.cargo || 'Asesor Comercial');
  const [correo, setCorreo] = useState(initialProfile.correo);
  const [telefono, setTelefono] = useState(initialProfile.telefono);
  const [color, setColor] = useState(initialProfile.color || '#dc2626');
  const [firmaDataUrl, setFirmaDataUrl] = useState(initialProfile.firmaDataUrl);
  const [applyToCurrent, setApplyToCurrent] = useState(true);
  const [error, setError] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setSavedAdvisorId(initialProfile.savedAdvisorId || '');
    setNombre(initialProfile.nombre);
    setCargo(initialProfile.cargo || 'Asesor Comercial');
    setCorreo(initialProfile.correo);
    setTelefono(initialProfile.telefono);
    setColor(initialProfile.color || '#dc2626');
    setFirmaDataUrl(initialProfile.firmaDataUrl);
    setError('');
  }, [open, initialProfile]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (firmaDataUrl) {
      const img = new Image();
      img.onload = () => {
        drawImageContainInCanvas(canvas, img, 8);
      };
      img.src = firmaDataUrl;
    }
  }, [open, firmaDataUrl]);

  if (!open) return null;

  const getPointerPos = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ('touches' in e) {
      const touch = e.touches[0];
      return {
        x: (touch.clientX - rect.left) * scaleX,
        y: (touch.clientY - rect.top) * scaleY,
      };
    }
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const startDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    drawingRef.current = true;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  };

  const moveDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const endDraw = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) {
      setFirmaDataUrl(canvas.toDataURL('image/png'));
    }
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setFirmaDataUrl('');
  };

  const handleUploadSignature = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) return;
      try {
        const normalized = await normalizeSignatureDataUrl(result);
        const compressed = await compressImageDataUrl(normalized.dataUrl, {
          maxWidth: 720,
          maxHeight: 260,
          maxLength: 240000,
          preserveTransparency: true,
        });
        setFirmaDataUrl(compressed);
      } catch {
        setFirmaDataUrl(result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nombre.trim()) {
      setError('Ingresa tu nombre completo como asesor para continuar.');
      return;
    }
    let cleanFirma = firmaDataUrl;
    if (cleanFirma) {
      try {
        const normalized = await normalizeSignatureDataUrl(cleanFirma);
        cleanFirma = await compressImageDataUrl(normalized.dataUrl, {
          maxWidth: 720,
          maxHeight: 260,
          maxLength: 240000,
          preserveTransparency: true,
        });
      } catch {
        // Keep original if normalization fails
      }
    }
    onSave(
      {
        ...initialProfile,
        savedAdvisorId: savedAdvisorId || initialProfile.savedAdvisorId,
        nombre: nombre.trim(),
        cargo: cargo.trim() || 'Asesor Comercial',
        correo: correo.trim(),
        telefono: telefono.trim(),
        color,
        firmaDataUrl: cleanFirma,
      },
      hasActiveProforma && applyToCurrent
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Datos del Asesor
            </h2>
            <p className="text-xs text-slate-500">
              {isAdmin
                ? 'Se guardan en ajustes para futuras proformas y colaboración en vivo.'
                : 'Configura tus datos y firma personal para tus proformas.'}
            </p>
          </div>
          {!requireName && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Cerrar"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {isAdmin && savedAdvisors.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <p className="mb-1.5 text-[11px] font-semibold text-slate-700">
                Seleccionar asesor guardado en ajustes:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {savedAdvisors.map((adv) => (
                  <button
                    key={adv.id}
                    type="button"
                    onClick={() => {
                      setSavedAdvisorId(adv.id);
                      setNombre(adv.nombre);
                      setCargo(adv.cargo);
                      setCorreo(adv.correo);
                      setTelefono(adv.telefono);
                      setColor(adv.color);
                      setFirmaDataUrl(adv.firmaDataUrl);
                    }}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      savedAdvisorId === adv.id
                        ? 'border-red-600 bg-red-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {adv.nombre}
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Nombre completo del asesor *
              </label>
              <input
                type="text"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej. Nombre y Apellido"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                autoFocus
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Cargo / Firma
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCargo('Asesor Comercial')}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      cargo === 'Asesor Comercial'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Asesor
                  </button>
                  <button
                    type="button"
                    onClick={() => setCargo('Gerencia')}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      cargo === 'Gerencia'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Gerencia
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={cargo}
                onChange={(e) => setCargo(e.target.value)}
                placeholder="Asesor Comercial"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Teléfono
              </label>
              <input
                type="text"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                placeholder="+504 0000-0000"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Correo electrónico
              </label>
              <input
                type="email"
                value={correo}
                onChange={(e) => setCorreo(e.target.value)}
                placeholder="asesor@empresa.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
              />
            </div>
          </div>

          {/* Firma digital del asesor */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                Firma del asesor (opcional, aparece en el PDF)
              </label>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50">
                  <Upload className="h-3 w-3" />
                  <span>Subir imagen</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleUploadSignature}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                >
                  <Eraser className="h-3 w-3" />
                  <span>Limpiar</span>
                </button>
              </div>
            </div>

            <canvas
              ref={canvasRef}
              width={440}
              height={110}
              onMouseDown={startDraw}
              onMouseMove={moveDraw}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={startDraw}
              onTouchMove={moveDraw}
              onTouchEnd={endDraw}
              className="h-28 w-full touch-none rounded-lg border border-dashed border-slate-300 bg-slate-50 cursor-crosshair"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Dibuja tu firma con el mouse o pantalla táctil.
            </p>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">
              Color de colaborador
            </span>
            <div className="flex items-center gap-2">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-6 w-6 rounded-full transition-transform ${
                    color === c ? 'scale-110 ring-2 ring-slate-900 ring-offset-2' : ''
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
          </div>

          {hasActiveProforma && (
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={applyToCurrent}
                onChange={(e) => setApplyToCurrent(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-600"
              />
              <span>Asignar mis datos y firma a la proforma actual</span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            {!requireName && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
            )}
            <button
              type="submit"
              className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
            >
              Guardar datos de asesor
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
