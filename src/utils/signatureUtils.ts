export interface NormalizedSignature {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Recorta márgenes vacíos/blancos de una firma digital y limpia fondo blanco sólido
 * manteniendo exactamente la proporción original (cero distorsión).
 */
export function normalizeSignatureDataUrl(
  src: string,
  maxDimension = 900
): Promise<NormalizedSignature> {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error('Empty signature source'));
      return;
    }

    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || 440;
      const natH = img.naturalHeight || 110;
      const scale = Math.min(maxDimension / natW, maxDimension / natH, 1);
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));

      const workCanvas = document.createElement('canvas');
      workCanvas.width = w;
      workCanvas.height = h;
      const ctx = workCanvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      // Detectar si las esquinas tienen fondo blanco/claro opaco (ej. JPG o foto escaneada)
      const cornerCoords = [
        0,
        (w - 1) * 4,
        (h - 1) * w * 4,
        ((h - 1) * w + (w - 1)) * 4,
      ];
      let opaqueLightCorners = 0;
      for (const idx of cornerCoords) {
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a > 230 && r > 220 && g > 220 && b > 220) {
          opaqueLightCorners += 1;
        }
      }
      const stripLightBackground = opaqueLightCorners >= 3;

      let minX = w;
      let minY = h;
      let maxX = -1;
      let maxY = -1;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          let a = data[i + 3];

          if (stripLightBackground && a > 0) {
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum >= 238) {
              a = 0;
              data[i + 3] = 0;
            } else if (lum > 205) {
              const factor = (238 - lum) / (238 - 205);
              a = Math.round(a * factor);
              data[i + 3] = a;
            }
          }

          if (a > 16) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }

      if (stripLightBackground) {
        ctx.putImageData(imageData, 0, 0);
      }

      // Si no se detectó trazo visible, devolver imagen limpia original
      if (maxX < minX || maxY < minY) {
        resolve({ dataUrl: workCanvas.toDataURL('image/png'), width: w, height: h });
        return;
      }

      const pad = 1;
      const sx = Math.max(0, minX - pad);
      const sy = Math.max(0, minY - pad);
      const sw = Math.min(w - sx, maxX - minX + 1 + pad * 2);
      const sh = Math.min(h - sy, maxY - minY + 1 + pad * 2);

      const outCanvas = document.createElement('canvas');
      outCanvas.width = Math.max(1, sw);
      outCanvas.height = Math.max(1, sh);
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) {
        resolve({ dataUrl: workCanvas.toDataURL('image/png'), width: w, height: h });
        return;
      }

      outCtx.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve({
        dataUrl: outCanvas.toDataURL('image/png'),
        width: sw,
        height: sh,
      });
    };
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Dibuja una imagen centrada y proporcional dentro de un canvas (sin estirar).
 */
export function drawImageContainInCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  padding = 8
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const availW = Math.max(1, canvas.width - padding * 2);
  const availH = Math.max(1, canvas.height - padding * 2);
  const natW = img.naturalWidth || availW;
  const natH = img.naturalHeight || availH;
  const scale = Math.min(availW / natW, availH / natH);
  const drawW = natW * scale;
  const drawH = natH * scale;
  const dx = (canvas.width - drawW) / 2;
  const dy = (canvas.height - drawH) / 2;

  ctx.drawImage(img, dx, dy, drawW, drawH);
}
