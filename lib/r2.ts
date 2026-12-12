import { S3Client, PutObjectCommand, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

const DEFAULT_R2_BUCKET_NAME = 'isabel-pepe';
const DEFAULT_R2_PUBLIC_URL = 'https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20MB
const ALLOWED_UPLOAD_FOLDERS = new Set(['products']);

const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
};

const ALLOWED_IMAGE_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
};

export function getR2Config() {
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || DEFAULT_R2_BUCKET_NAME).trim();
  const publicUrl = (process.env.R2_PUBLIC_URL || DEFAULT_R2_PUBLIC_URL).trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error('Missing required R2 environment configuration (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)');
  }

  return { accountId, accessKeyId, secretAccessKey, bucketName, publicUrl };
}

export function getR2Client(): S3Client {
  const { accountId, accessKeyId, secretAccessKey } = getR2Config();

  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    forcePathStyle: true,
  });
}

// Proxy getter for backwards compatibility
export const r2Client = new Proxy({} as S3Client, {
  get(_target, prop) {
    const client = getR2Client();
    const val = (client as unknown as Record<string | symbol, unknown>)[prop];
    return typeof val === 'function' ? (val as (...args: unknown[]) => unknown).bind(client) : val;
  }
});

export type UploadableFile = File | Blob | Buffer | Uint8Array;

export interface UploadToR2Options {
  originalName?: string;
  mimeType?: string;
}

function sanitizeKeyPart(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

function validateFolder(folder: string): string {
  const cleaned = (folder || 'products').trim().replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\\') || cleaned.includes('/')) {
    throw new Error('Cartella di destinazione non consentita');
  }
  if (!ALLOWED_UPLOAD_FOLDERS.has(cleaned)) {
    throw new Error('Cartella di destinazione non consentita');
  }
  return cleaned;
}

function assertSafeR2Key(key: string): string {
  const cleaned = (key || '').trim();
  if (
    !cleaned ||
    cleaned.startsWith('/') ||
    cleaned.includes('..') ||
    cleaned.includes('\\') ||
    /[\r\n\0]/.test(cleaned)
  ) {
    throw new Error('Chiave R2 non valida');
  }
  return cleaned;
}

/**
 * Verifies real binary magic bytes for supported raster image formats.
 * Returns canonical { ext, mime } derived strictly from bytes — never from client headers.
 */
function detectImageFromMagicBytes(buf: Buffer): { ext: string; mime: string } | null {
  if (!buf || buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  // GIF: GIF87a or GIF89a
  const gifSig = buf.toString('ascii', 0, 6);
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  // BMP: BM
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return { ext: 'bmp', mime: 'image/bmp' };
  }
  // TIFF: II*\0 or MM\0*
  if (
    (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
    (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
  ) {
    return { ext: 'tiff', mime: 'image/tiff' };
  }
  // ISO-BMFF (AVIF supported; HEIC/HEIF rejected explicitly with helpful error)
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase();
    if (brand === 'avif' || brand === 'avis') {
      return { ext: 'avif', mime: 'image/avif' };
    }
  }

  return null;
}

function validateDeclaredMetadata(originalName?: string, mimeType?: string): void {
  const normalizedMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = originalName && originalName.includes('.')
    ? originalName.split('.').pop()?.toLowerCase().trim() || ''
    : '';

  if (normalizedMime.includes('svg') || ext === 'svg' || normalizedMime === 'application/pdf' || ext === 'pdf') {
    throw new Error('Formato file non consentito per il caricamento su R2 (SVG/PDF disabilitati)');
  }
  if (normalizedMime === 'image/heic' || normalizedMime === 'image/heif' || ext === 'heic' || ext === 'heif') {
    throw new Error('Formato HEIC/HEIF non supportato dal server: converti o carica in JPG, PNG o WebP');
  }

  // Both declared MIME (when present) AND declared extension (when present) must be in strict raster allowlists.
  if (normalizedMime && normalizedMime !== 'application/octet-stream' && !ALLOWED_IMAGE_MIME_TO_EXT[normalizedMime]) {
    throw new Error('Tipo MIME non consentito: sono ammesse esclusivamente immagini raster');
  }
  if (ext && !ALLOWED_IMAGE_EXT_TO_MIME[ext]) {
    throw new Error('Estensione file non consentita: sono ammesse esclusivamente immagini raster');
  }
}

export async function uploadToR2(
  file: UploadableFile,
  folder: string = 'products',
  customName?: string,
  options?: UploadToR2Options
): Promise<string> {
  const { bucketName, publicUrl } = getR2Config();
  const cleanFolder = validateFolder(folder);

  // 1. Normalize buffer and extract metadata
  let buffer: Buffer;
  let originalName = options?.originalName;
  let originalMime = options?.mimeType;

  if (Buffer.isBuffer(file)) {
    buffer = file;
  } else if (file instanceof Uint8Array) {
    buffer = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  } else if (typeof (file as Blob).arrayBuffer === 'function') {
    const arrayBuffer = await (file as Blob).arrayBuffer();
    buffer = Buffer.from(arrayBuffer);
    if ('name' in file && typeof (file as { name: unknown }).name === 'string') {
      originalName = originalName || (file as { name: string }).name;
    }
    if ('type' in file && typeof (file as { type: unknown }).type === 'string') {
      originalMime = originalMime || (file as { type: string }).type;
    }
  } else {
    throw new Error('Tipo di file non supportato per uploadToR2');
  }

  if (buffer.length === 0) {
    throw new Error('File vuoto non consentito');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('La dimensione del file supera il limite massimo consentito (20MB)');
  }

  // 2. Strict metadata + binary magic-byte validation (fail-closed)
  validateDeclaredMetadata(originalName, originalMime);
  const detected = detectImageFromMagicBytes(buffer);
  if (!detected) {
    throw new Error('Contenuto file non valido: firma binaria non riconosciuta come immagine raster');
  }

  // Always derive fallback ContentType/extension strictly from verified magic bytes, never from client headers
  let finalBuffer = buffer;
  let finalContentType = detected.mime;
  let finalExt = detected.ext;

  // 3. Re-encode through sharp (ESM-safe dynamic import; converts BMP via jimp first if needed)
  let sharpMod: any = null;
  try {
    const imported = await import('sharp');
    sharpMod = imported?.default || imported;
  } catch {
    sharpMod = null;
  }

  let processBuffer = buffer;
  if (detected.ext === 'bmp') {
    try {
      const { Jimp } = await import('jimp');
      const img = await Jimp.read(buffer);
      processBuffer = await img.getBuffer('image/png');
      finalBuffer = processBuffer;
      finalContentType = 'image/png';
      finalExt = 'png';
    } catch {
      throw new Error('Immagine BMP corrotta o non elaborabile in sicurezza');
    }
  }

  if (sharpMod) {
    try {
      const metadata = await sharpMod(processBuffer).metadata();
      if (!metadata?.format || metadata.format === 'svg') {
        throw new Error('Formato immagine non valido');
      }
      finalBuffer = await sharpMod(processBuffer)
        .rotate()
        .resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 85, effort: 4 })
        .toBuffer();
      finalContentType = 'image/webp';
      finalExt = 'webp';
    } catch {
      // Fail closed if sharp is present and rejects a malformed/polyglot payload
      throw new Error('Immagine corrotta o non elaborabile in sicurezza');
    }
  }

  // 4. Key Generation & Sanitization
  let baseFileName = '';
  if (customName && customName.trim()) {
    const strippedName = customName.replace(/\.[^/.]+$/, '').trim();
    baseFileName = sanitizeKeyPart(strippedName) || `upload-${Date.now()}`;
  } else {
    baseFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  const key = `${cleanFolder}/${baseFileName}.${finalExt}`;

  // 5. Upload to Cloudflare R2
  const client = getR2Client();
  const command = new PutObjectCommand({
    Bucket: bucketName,
    Key: key,
    Body: finalBuffer,
    ContentLength: finalBuffer.length,
    ContentType: finalContentType,
    CacheControl: 'public, max-age=31536000, immutable',
  });

  await client.send(command);

  const cleanPublicUrl = publicUrl.replace(/\/+$/, '');
  return `${cleanPublicUrl}/${key}`;
}

export async function renameR2Object(oldKey: string, newKey: string): Promise<boolean> {
  try {
    const safeOld = assertSafeR2Key(oldKey);
    const safeNew = assertSafeR2Key(newKey);
    const { bucketName } = getR2Config();
    const client = getR2Client();

    await client.send(new CopyObjectCommand({
      Bucket: bucketName,
      CopySource: `${bucketName}/${encodeURIComponent(safeOld).replace(/%2F/g, '/')}`,
      Key: safeNew
    }));

    await client.send(new DeleteObjectCommand({
      Bucket: bucketName,
      Key: safeOld
    }));

    return true;
  } catch (error) {
    console.error("Errore nella rinominazione su R2:", error);
    return false;
  }
}

export async function deleteR2Object(key: string): Promise<boolean> {
  try {
    const safeKey = assertSafeR2Key(key);
    const { bucketName } = getR2Config();
    const client = getR2Client();

    await client.send(new DeleteObjectCommand({
      Bucket: bucketName,
      Key: safeKey
    }));

    return true;
  } catch (error) {
    console.error("Errore nella cancellazione da R2:", error);
    return false;
  }
}
