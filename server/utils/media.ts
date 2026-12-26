import { base64ToBytes } from './crypto.js';
import { HttpError } from './http.js';

export interface DecodedImage {
  ext: 'png' | 'jpg' | 'webp';
  contentType: 'image/png' | 'image/jpeg' | 'image/webp';
  base64Data: string;
  sizeBytes: number;
}

function matchesPngMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function matchesJpegMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function matchesWebpMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  );
}

export function validateImageDataUrl(dataUrl: string, maxBytes = 1.5 * 1024 * 1024): DecodedImage {
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new HttpError(400, 'Formato de imagem inválido. Utilize PNG, JPG ou WEBP.');
  }

  const declared = match[1];
  const base64Data = match[2];
  const approxBytes = Math.floor((base64Data.length * 3) / 4);
  if (approxBytes > maxBytes) {
    throw new HttpError(400, 'A imagem excede o limite máximo permitido de 1,5 MB.');
  }

  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(base64Data);
  } catch {
    throw new HttpError(400, 'Conteúdo base64 da imagem inválido.');
  }

  if (bytes.length > maxBytes) {
    throw new HttpError(400, 'A imagem excede o limite máximo permitido de 1,5 MB.');
  }

  if (declared === 'png') {
    if (!matchesPngMagic(bytes)) {
      throw new HttpError(400, 'O arquivo enviado não corresponde a uma imagem PNG válida.');
    }
    return { ext: 'png', contentType: 'image/png', base64Data, sizeBytes: bytes.length };
  }

  if (declared === 'jpg' || declared === 'jpeg') {
    if (!matchesJpegMagic(bytes)) {
      throw new HttpError(400, 'O arquivo enviado não corresponde a uma imagem JPEG válida.');
    }
    return { ext: 'jpg', contentType: 'image/jpeg', base64Data, sizeBytes: bytes.length };
  }

  if (!matchesWebpMagic(bytes)) {
    throw new HttpError(400, 'O arquivo enviado não corresponde a uma imagem WEBP válida.');
  }
  return { ext: 'webp', contentType: 'image/webp', base64Data, sizeBytes: bytes.length };
}

export function isSafeImageUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/uploads/')) {
    return /^\/uploads\/[a-zA-Z0-9._-]+$/.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
