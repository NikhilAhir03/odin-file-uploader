import path from 'node:path';
import multer from 'multer';

export const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

const bytesOf = (text) => [...text].map((char) => char.charCodeAt(0));
const startsWith = (buffer, bytes, offset = 0) =>
  buffer.length >= offset + bytes.length && bytes.every((byte, i) => buffer[offset + i] === byte);

// Checks on the first bytes of a file, so a renamed file can't pretend to be another type
const looksLikeZip = (buffer) =>
  startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buffer, [0x50, 0x4b, 0x05, 0x06]);
const looksLikeText = (buffer) => !buffer.subarray(0, 8192).includes(0);
const looksLikeJpeg = (buffer) => startsWith(buffer, [0xff, 0xd8, 0xff]);

const JPEG = {
  mimeType: 'image/jpeg',
  accepts: ['image/jpeg', 'image/pjpeg'],
  check: looksLikeJpeg,
};

const officeType = (mimeType) => ({
  mimeType,
  accepts: [mimeType, 'application/zip', 'application/octet-stream'],
  check: looksLikeZip,
});

export const FILE_TYPES = {
  '.jpg': JPEG,
  '.jpeg': JPEG,
  '.png': {
    mimeType: 'image/png',
    accepts: ['image/png'],
    check: (buffer) => startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  '.gif': {
    mimeType: 'image/gif',
    accepts: ['image/gif'],
    check: (buffer) => startsWith(buffer, bytesOf('GIF87a')) || startsWith(buffer, bytesOf('GIF89a')),
  },
  '.webp': {
    mimeType: 'image/webp',
    accepts: ['image/webp'],
    check: (buffer) => startsWith(buffer, bytesOf('RIFF')) && startsWith(buffer, bytesOf('WEBP'), 8),
  },
  '.pdf': {
    mimeType: 'application/pdf',
    accepts: ['application/pdf', 'application/x-pdf'],
    check: (buffer) => startsWith(buffer, bytesOf('%PDF-')),
  },
  '.txt': {
    mimeType: 'text/plain',
    accepts: ['text/plain'],
    check: looksLikeText,
  },
  '.md': {
    mimeType: 'text/markdown',
    accepts: ['text/markdown', 'text/x-markdown', 'text/plain', 'application/octet-stream'],
    check: looksLikeText,
  },
  '.csv': {
    mimeType: 'text/csv',
    accepts: ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'],
    check: looksLikeText,
  },
  '.docx': officeType('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  '.xlsx': officeType('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
  '.pptx': officeType('application/vnd.openxmlformats-officedocument.presentationml.presentation'),
  '.zip': {
    mimeType: 'application/zip',
    accepts: ['application/zip', 'application/x-zip-compressed', 'application/x-zip', 'application/octet-stream'],
    check: looksLikeZip,
  },
  '.mp3': {
    mimeType: 'audio/mpeg',
    accepts: ['audio/mpeg', 'audio/mp3'],
    check: (buffer) =>
      startsWith(buffer, bytesOf('ID3')) || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0),
  },
  '.mp4': {
    mimeType: 'video/mp4',
    accepts: ['video/mp4'],
    check: (buffer) => startsWith(buffer, bytesOf('ftyp'), 4),
  },
};

export const ACCEPT_ATTRIBUTE = Object.keys(FILE_TYPES).join(',');
export const ALLOWED_TYPES_TEXT = [...new Set(Object.keys(FILE_TYPES).map((ext) => ext.slice(1)))]
  .filter((ext) => ext !== 'jpeg')
  .map((ext) => ext.toUpperCase())
  .join(', ');

export function getFileType(fileName) {
  return Object.hasOwn(FILE_TYPES, path.extname(fileName).toLowerCase())
    ? FILE_TYPES[path.extname(fileName).toLowerCase()]
    : undefined;
}

// Keeps only the base name, without control characters, and at most 255 characters long
export function cleanFileName(originalName) {
  const baseName = String(originalName ?? '').split(/[\\/]/).pop();
  const cleaned = baseName
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 255) return cleaned;
  const ext = path.extname(cleaned).slice(0, 10);
  return cleaned.slice(0, 255 - ext.length) + ext;
}

export const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 5,
    parts: 6,
    fieldSize: 1024,
  },
  fileFilter(req, file, cb) {
    const type = getFileType(cleanFileName(file.originalname));
    if (!type || !type.accepts.includes(file.mimetype.toLowerCase())) {
      req.fileValidationError = `"${cleanFileName(file.originalname)}" is not an allowed file type. Allowed types: ${ALLOWED_TYPES_TEXT}.`;
      return cb(null, false);
    }
    return cb(null, true);
  },
});
