import { randomUUID } from 'node:crypto';
import { body, validationResult } from 'express-validator';
import * as db from '../db/queries.js';
import { uploadLimits } from './fileController.js';
import { isUuid, parseId, setFlash, renderNotFound, removeStoredFiles } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;

export const SHARE_DURATIONS = {
  '1d': { label: '1 day', ms: DAY },
  '3d': { label: '3 days', ms: 3 * DAY },
  '7d': { label: '7 days', ms: 7 * DAY },
  '10d': { label: '10 days', ms: 10 * DAY },
  '30d': { label: '30 days', ms: 30 * DAY },
};

const folderNameRules = [
  body('name')
    .isString()
    .withMessage('Give the folder a name.')
    .bail()
    .trim()
    .notEmpty()
    .withMessage('Give the folder a name.')
    .bail()
    .isLength({ max: 60 })
    .withMessage('Folder names can be up to 60 characters.'),
];

const DUPLICATE_NAME = 'You already have a folder with that name.';

async function findFolder(req, res) {
  const id = parseId(req.params.id);
  const folder = id ? await db.getFolder(req.user.id, id) : undefined;
  if (!folder) renderNotFound(res);
  return folder;
}

function shareUrl(req, linkId) {
  const base = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;
  return `${base.replace(/\/+$/, '')}/share/${linkId}`;
}

export const createFolder = [
  ...folderNameRules,
  async (req, res) => {
    const errors = validationResult(req).array();
    if (errors.length > 0) {
      setFlash(req, 'error', errors[0].msg);
      return res.redirect('/');
    }
    const duplicate = () => {
      setFlash(req, 'error', DUPLICATE_NAME);
      return res.redirect('/');
    };
    if (await db.folderNameTaken(req.user.id, req.body.name)) return duplicate();
    try {
      const folder = await db.createFolder(req.user.id, req.body.name);
      setFlash(req, 'success', `Created the folder "${folder.name}".`);
      return res.redirect(`/folders/${folder.id}`);
    } catch (err) {
      // The same name was added between the check and the insert
      if (db.isUniqueViolation(err)) return duplicate();
      throw err;
    }
  },
];

export async function showFolder(req, res) {
  const folder = await findFolder(req, res);
  if (!folder) return;
  const [files, links] = await Promise.all([
    db.getFiles(req.user.id, folder.id),
    db.getActiveShareLinks(folder.id),
  ]);
  const shareLinks = links.map((link) => ({ ...link, url: shareUrl(req, link.id) }));
  res.render('folder', {
    title: folder.name,
    folder,
    files,
    shareLinks,
    durations: SHARE_DURATIONS,
    uploadLimits,
  });
}

export async function editFolderGet(req, res) {
  const folder = await findFolder(req, res);
  if (!folder) return;
  res.render('folder-form', { title: `Rename ${folder.name}`, folder, name: folder.name, errors: [] });
}

export const editFolderPost = [
  ...folderNameRules,
  async (req, res) => {
    const folder = await findFolder(req, res);
    if (!folder) return;

    const showErrors = (errors) =>
      res.status(400).render('folder-form', {
        title: `Rename ${folder.name}`,
        folder,
        name: req.body?.name ?? '',
        errors,
      });

    const errors = validationResult(req).array();
    if (errors.length > 0) return showErrors(errors);
    if (await db.folderNameTaken(req.user.id, req.body.name, folder.id)) {
      return showErrors([{ msg: DUPLICATE_NAME }]);
    }
    try {
      const renamed = await db.renameFolder(req.user.id, folder.id, req.body.name);
      if (!renamed) return renderNotFound(res);
      setFlash(req, 'success', `Renamed the folder to "${renamed.name}".`);
      return res.redirect(`/folders/${folder.id}`);
    } catch (err) {
      if (db.isUniqueViolation(err)) return showErrors([{ msg: DUPLICATE_NAME }]);
      throw err;
    }
  },
];

export async function deleteFolder(req, res) {
  const folder = await findFolder(req, res);
  if (!folder) return;

  const storageKeys = await db.deleteFolder(req.user.id, folder.id);
  if (!storageKeys) return renderNotFound(res);
  await removeStoredFiles(storageKeys);

  const count = storageKeys.length;
  setFlash(
    req,
    'success',
    `Deleted the folder "${folder.name}"${count ? ` and its ${count} ${count === 1 ? 'file' : 'files'}` : ''}.`,
  );
  return res.redirect('/');
}

export async function createShareLink(req, res) {
  const folder = await findFolder(req, res);
  if (!folder) return;

  const choice = req.body?.duration;
  const duration = Object.hasOwn(SHARE_DURATIONS, String(choice)) ? SHARE_DURATIONS[choice] : undefined;
  if (!duration) {
    setFlash(req, 'error', 'Choose how long the link should work.');
    return res.redirect(`/folders/${folder.id}#sharing`);
  }

  await db.createShareLink(randomUUID(), folder.id, new Date(Date.now() + duration.ms));
  setFlash(req, 'success', `Created a share link that works for ${duration.label}.`);
  return res.redirect(`/folders/${folder.id}#sharing`);
}

export async function deleteShareLink(req, res) {
  const folder = await findFolder(req, res);
  if (!folder) return;

  const removed =
    isUuid(req.params.linkId) &&
    (await db.deleteShareLink(req.user.id, folder.id, req.params.linkId));
  setFlash(
    req,
    removed ? 'success' : 'error',
    removed ? 'The share link no longer works.' : 'That share link does not exist anymore.',
  );
  return res.redirect(`/folders/${folder.id}#sharing`);
}
