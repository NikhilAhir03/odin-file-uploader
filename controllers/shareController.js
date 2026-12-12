import * as db from '../db/queries.js';
import { isUuid, parseId, renderNotFound, sendStoredFile } from './helpers.js';

// Finds a share link that still works, or answers with an error page
async function findActiveLink(req, res) {
  const link = isUuid(req.params.linkId)
    ? await db.getShareLink(req.params.linkId)
    : undefined;

  if (!link) {
    res.status(404).render('share-unavailable', { title: 'Link not found', expired: false });
    return undefined;
  }
  if (new Date(link.expiresAt) <= new Date()) {
    res.status(410).render('share-unavailable', { title: 'Link expired', expired: true });
    return undefined;
  }
  return link;
}

export async function showSharedFolder(req, res) {
  const link = await findActiveLink(req, res);
  if (!link) return;
  const files = await db.getFiles(link.ownerId, link.folderId);
  res.render('share', { title: link.folderName, link, files });
}

export async function downloadSharedFile(req, res) {
  const link = await findActiveLink(req, res);
  if (!link) return;
  const fileId = parseId(req.params.fileId);
  const file = fileId ? await db.getFileInFolder(link.folderId, fileId) : undefined;
  if (!file) return renderNotFound(res);
  await sendStoredFile(res, file);
}
