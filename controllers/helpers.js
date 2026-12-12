import { isValidId } from '../db/queries.js';
import storage from '../storage/index.js';

export function requireLogin(req, res, next) {
  if (req.isAuthenticated()) return next();
  return res.redirect('/log-in');
}

export function redirectIfLoggedIn(req, res, next) {
  if (req.isAuthenticated()) return res.redirect('/');
  return next();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value) => typeof value === 'string' && UUID_PATTERN.test(value);

// Turns a route parameter into a database id, or null when it isn't one
export function parseId(value) {
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) return null;
  const id = Number(value);
  return isValidId(id) ? id : null;
}

export function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

export function renderNotFound(res) {
  res.status(404).render('404', { title: 'Page not found' });
}

// Sends a stored file to the browser as a download
export async function sendStoredFile(res, file) {
  try {
    await storage.sendDownload(res, file);
  } catch (err) {
    if (res.headersSent) {
      // The download had already started (for example the visitor cancelled it)
      console.error(`Download of file ${file.id} was interrupted:`, err.message);
      return;
    }
    if (err.code === 'ENOENT') {
      res.status(404).render('404', { title: 'File missing' });
      return;
    }
    throw err;
  }
}

// Deletes files from storage. Failures are logged, since the database rows are already gone.
export async function removeStoredFiles(storageKeys) {
  if (storageKeys.length === 0) return;
  try {
    await storage.remove(storageKeys);
  } catch (err) {
    console.error('Could not remove stored files:', storageKeys, err);
  }
}
