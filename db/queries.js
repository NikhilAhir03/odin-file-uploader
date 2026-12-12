import { prisma } from '../lib/prisma.js';

const MAX_ID = 2147483647;
export const isValidId = (id) => Number.isInteger(id) && id > 0 && id <= MAX_ID;

// Prisma's error code for a unique constraint violation
export const isUniqueViolation = (err) => err?.code === 'P2002';

const userFields = { id: true, username: true, createdAt: true };
const folderFields = { id: true, name: true, createdAt: true };
const fileFields = {
  id: true,
  name: true,
  size: true,
  mimeType: true,
  storageKey: true,
  folderId: true,
  createdAt: true,
};

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id - b.id;

/* ===== Users ===== */

export function createUser(username, passwordHash) {
  return prisma.user.create({ data: { username, passwordHash }, select: userFields });
}

export function getUserById(id) {
  if (!isValidId(id)) return null;
  return prisma.user.findUnique({ where: { id }, select: userFields });
}

// Usernames are matched without caring about capital letters
export function getUserByUsername(username) {
  return prisma.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' } },
    select: { ...userFields, passwordHash: true },
  });
}

/* ===== Folders ===== */

export async function getFolders(ownerId) {
  const [folders, sizes] = await Promise.all([
    prisma.folder.findMany({
      where: { ownerId },
      select: { ...folderFields, _count: { select: { files: true } } },
    }),
    prisma.file.groupBy({
      by: ['folderId'],
      where: { ownerId, folderId: { not: null } },
      _sum: { size: true },
    }),
  ]);
  const totalSizes = new Map(sizes.map((row) => [row.folderId, row._sum.size ?? 0]));

  return folders
    .map(({ _count, ...folder }) => ({
      ...folder,
      fileCount: _count.files,
      totalSize: totalSizes.get(folder.id) ?? 0,
    }))
    .sort(byName);
}

export function getFolder(ownerId, id) {
  if (!isValidId(id)) return null;
  return prisma.folder.findFirst({ where: { id, ownerId }, select: folderFields });
}

// True when the user already has a folder with this name, ignoring capital letters
export async function folderNameTaken(ownerId, name, exceptFolderId = null) {
  const match = await prisma.folder.findFirst({
    where: {
      ownerId,
      name: { equals: name, mode: 'insensitive' },
      ...(exceptFolderId ? { NOT: { id: exceptFolderId } } : {}),
    },
    select: { id: true },
  });
  return match !== null;
}

export function createFolder(ownerId, name) {
  return prisma.folder.create({ data: { ownerId, name }, select: folderFields });
}

export async function renameFolder(ownerId, id, name) {
  const { count } = await prisma.folder.updateMany({ where: { id, ownerId }, data: { name } });
  return count > 0 ? { id, name } : null;
}

// Deletes a folder along with its files and share links.
// Returns the storage keys of the deleted files, or null if there was no such folder.
export function deleteFolder(ownerId, id) {
  if (!isValidId(id)) return null;
  return prisma.$transaction(async (tx) => {
    const files = await tx.file.findMany({
      where: { ownerId, folderId: id },
      select: { storageKey: true },
    });
    const { count } = await tx.folder.deleteMany({ where: { id, ownerId } });
    return count > 0 ? files.map((file) => file.storageKey) : null;
  });
}

/* ===== Files ===== */

// Files in a folder, or the files that aren't in any folder when folderId is null
export function getFiles(ownerId, folderId) {
  return prisma.file.findMany({
    where: { ownerId, folderId },
    select: fileFields,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}

export async function getFile(ownerId, id) {
  if (!isValidId(id)) return null;
  const file = await prisma.file.findFirst({
    where: { id, ownerId },
    select: { ...fileFields, folder: { select: { name: true } } },
  });
  if (!file) return null;
  const { folder, ...details } = file;
  return { ...details, folderName: folder ? folder.name : null };
}

export function createFile({ ownerId, folderId, name, size, mimeType, storageKey }) {
  return prisma.file.create({
    data: { ownerId, folderId, name, size, mimeType, storageKey },
    select: fileFields,
  });
}

export async function moveFile(ownerId, id, folderId) {
  const { count } = await prisma.file.updateMany({ where: { id, ownerId }, data: { folderId } });
  return count > 0;
}

export async function deleteFile(ownerId, id) {
  if (!isValidId(id)) return null;
  const file = await prisma.file.findFirst({ where: { id, ownerId }, select: fileFields });
  if (!file) return null;
  const { count } = await prisma.file.deleteMany({ where: { id, ownerId } });
  return count > 0 ? file : null;
}

/* ===== Share links ===== */

export function createShareLink(id, folderId, expiresAt) {
  return prisma.shareLink.create({
    data: { id, folderId, expiresAt },
    select: { id: true, expiresAt: true },
  });
}

export function getActiveShareLinks(folderId) {
  return prisma.shareLink.findMany({
    where: { folderId, expiresAt: { gt: new Date() } },
    select: { id: true, expiresAt: true, createdAt: true },
    orderBy: { expiresAt: 'asc' },
  });
}

export async function deleteShareLink(ownerId, folderId, id) {
  const { count } = await prisma.shareLink.deleteMany({
    where: { id, folderId, folder: { ownerId } },
  });
  return count > 0;
}

export async function getShareLink(id) {
  const link = await prisma.shareLink.findUnique({
    where: { id },
    select: {
      id: true,
      expiresAt: true,
      folder: {
        select: { id: true, name: true, ownerId: true, owner: { select: { username: true } } },
      },
    },
  });
  if (!link) return null;
  return {
    id: link.id,
    expiresAt: link.expiresAt,
    folderId: link.folder.id,
    folderName: link.folder.name,
    ownerId: link.folder.ownerId,
    ownerName: link.folder.owner.username,
  };
}

export function getFileInFolder(folderId, id) {
  if (!isValidId(id)) return null;
  return prisma.file.findFirst({ where: { id, folderId }, select: fileFields });
}
