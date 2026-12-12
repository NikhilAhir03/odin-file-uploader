import path from 'node:path';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import * as db from '../db/queries.js';
import storage from '../storage/index.js';
import {
  upload,
  MAX_FILE_SIZE,
  ACCEPT_ATTRIBUTE,
  ALLOWED_TYPES_TEXT,
  cleanFileName,
  getFileType,
} from '../config/upload.js';
import { formatBytes } from '../lib/format.js';
import {
  parseId,
  setFlash,
  renderNotFound,
  sendStoredFile,
  removeStoredFiles,
} from './helpers.js';

// Details every page with an upload form needs
export const uploadLimits = {
  accept: ACCEPT_ATTRIBUTE,
  allowedTypes: ALLOWED_TYPES_TEXT,
  maxSize: formatBytes(MAX_FILE_SIZE),
};

export async function home(req, res) {
  const [folders, files] = await Promise.all([
    db.getFolders(req.user.id),
    db.getFiles(req.user.id, null),
  ]);
  res.render('home', { title: 'My files', folders, files, uploadLimits });
}

// Runs multer and turns its limit errors into messages for the user
function receiveUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      req.fileValidationError =
        err.code === 'LIMIT_FILE_SIZE'
          ? `That file is too big. Files can be up to ${formatBytes(MAX_FILE_SIZE)}.`
          : 'That upload could not be read. Please choose one file and try again.';
      return next();
    }
    return next(err);
  });
}

async function saveUpload(req, res) {
  const folderField = req.body?.folderId ?? '';
  let folder = null;
  if (folderField !== '') {
    const folderId = parseId(folderField);
    folder = folderId ? await db.getFolder(req.user.id, folderId) : undefined;
    if (!folder) {
      setFlash(req, 'error', 'That folder does not exist anymore.');
      return res.redirect('/');
    }
  }
  const backTo = folder ? `/folders/${folder.id}` : '/';
  const fail = (message) => {
    setFlash(req, 'error', message);
    return res.redirect(backTo);
  };

  if (req.fileValidationError) return fail(req.fileValidationError);
  if (!req.file) return fail('Choose a file to upload.');

  const name = cleanFileName(req.file.originalname);
  const type = getFileType(name);
  if (!type) return fail(`"${name}" is not an allowed file type. Allowed types: ${ALLOWED_TYPES_TEXT}.`);
  if (req.file.size === 0) return fail(`"${name}" is empty.`);
  if (!type.check(req.file.buffer)) {
    return fail(`"${name}" does not look like a real ${path.extname(name).slice(1).toUpperCase()} file.`);
  }

  const storageKey = `${req.user.id}/${randomUUID()}${path.extname(name).toLowerCase()}`;
  await storage.save(storageKey, req.file.buffer, type.mimeType);
  try {
    await db.createFile({
      ownerId: req.user.id,
      folderId: folder ? folder.id : null,
      name,
      size: req.file.size,
      mimeType: type.mimeType,
      storageKey,
    });
  } catch (err) {
    await removeStoredFiles([storageKey]);
    throw err;
  }

  setFlash(req, 'success', `Uploaded "${name}".`);
  return res.redirect(backTo);
}

export const uploadFile = [receiveUpload, saveUpload];

async function findFile(req, res) {
  const id = parseId(req.params.id);
  const file = id ? await db.getFile(req.user.id, id) : undefined;
  if (!file) renderNotFound(res);
  return file;
}

export async function showFile(req, res) {
  const file = await findFile(req, res);
  if (!file) return;
  const folders = await db.getFolders(req.user.id);
  res.render('file', { title: file.name, file, folders });
}

export async function downloadFile(req, res) {
  const file = await findFile(req, res);
  if (!file) return;
  await sendStoredFile(res, file);
}

export async function moveFile(req, res) {
  const file = await findFile(req, res);
  if (!file) return;

  const target = req.body?.folderId ?? '';
  let folder = null;
  if (target !== '') {
    const folderId = parseId(target);
    folder = folderId ? await db.getFolder(req.user.id, folderId) : undefined;
    if (!folder) {
      setFlash(req, 'error', 'Choose a folder to move the file to.');
      return res.redirect(`/files/${file.id}`);
    }
  }

  await db.moveFile(req.user.id, file.id, folder ? folder.id : null);
  setFlash(req, 'success', folder ? `Moved to "${folder.name}".` : 'Moved out of its folder.');
  return res.redirect(`/files/${file.id}`);
}

export async function deleteFile(req, res) {
  const id = parseId(req.params.id);
  const file = id ? await db.deleteFile(req.user.id, id) : undefined;
  if (!file) return renderNotFound(res);

  await removeStoredFiles([file.storageKey]);
  setFlash(req, 'success', `Deleted "${file.name}".`);
  return res.redirect(file.folderId ? `/folders/${file.folderId}` : '/');
}
