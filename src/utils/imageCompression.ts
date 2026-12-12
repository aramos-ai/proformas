export interface CompressImageOptions {
  maxWidth: number;
  maxHeight: number;
  maxLength: number;
  preserveTransparency?: boolean;
}

/**
 * Redimensiona y comprime una imagen Data URL (PNG/WebP/JPEG) en el navegador
 * para garantizar que quepa dentro de los límites de Firestore (<= maxLength chars)
 * manteniendo nitidez para vista previa y exportación PDF.
 */
export function compressImageDataUrl(
  src: string,
  options: CompressImageOptions
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!src) {
      resolve('');
      return;
    }

    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || options.maxWidth;
      const natH = img.naturalHeight || options.maxHeight;
      const baseScale = Math.min(options.maxWidth / natW, options.maxHeight / natH, 1);

      const tryEncode = (scaleFactor: number, quality: number, mime: string): string => {
        const w = Math.max(1, Math.round(natW * baseScale * scaleFactor));
        const h = Math.max(1, Math.round(natH * baseScale * scaleFactor));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return src;
        if (!options.preserveTransparency && mime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
        } else {
          ctx.clearRect(0, 0, w, h);
        }
        ctx.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL(mime, quality);
      };

      // Intentar primero WebP (soporta transparencia y comprime 5x-10x mejor que PNG)
      const attempts: Array<[number, number, string]> = [
        [1, 0.88, 'image/webp'],
        [1, 0.72, 'image/webp'],
        [0.8, 0.65, 'image/webp'],
        [0.65, 0.55, 'image/webp'],
        [0.5, 0.5, 'image/webp'],
        [0.45, 0.8, options.preserveTransparency ? 'image/png' : 'image/jpeg'],
        [0.35, 0.6, options.preserveTransparency ? 'image/png' : 'image/jpeg'],
      ];

      for (const [scaleFactor, quality, mime] of attempts) {
        const encoded = tryEncode(scaleFactor, quality, mime);
        if (encoded.length <= options.maxLength) {
          resolve(encoded);
          return;
        }
      }

      // Último recurso muy compacto
      const fallback = tryEncode(0.25, 0.45, 'image/webp');
      resolve(fallback.slice(0, options.maxLength));
    };

    img.onerror = (err) => reject(err);
    img.src = src;
  });
}
