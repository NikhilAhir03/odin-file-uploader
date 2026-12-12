import fs from 'node:fs/promises';
import path from 'node:path';

// Keeps uploaded files in a folder on the server's disk
export function createLocalStorage(directory) {
  const root = path.resolve(directory);

  const pathFor = (key) => {
    const fullPath = path.resolve(root, key);
    if (!fullPath.startsWith(root + path.sep)) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    return fullPath;
  };

  return {
    name: 'local',

    async save(key, buffer) {
      const fullPath = pathFor(key);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, buffer, { flag: 'wx' });
    },

    async remove(keys) {
      await Promise.all(keys.map((key) => fs.rm(pathFor(key), { force: true })));
    },

    sendDownload(res, file) {
      return new Promise((resolve, reject) => {
        res.download(pathFor(file.storageKey), file.name, (err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
