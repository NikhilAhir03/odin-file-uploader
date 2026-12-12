import { Router } from 'express';
import * as folderController from '../controllers/folderController.js';
import { requireLogin } from '../controllers/helpers.js';

const folderRouter = Router();

folderRouter.use(requireLogin);

folderRouter.post('/', folderController.createFolder);
folderRouter.get('/:id', folderController.showFolder);
folderRouter.get('/:id/edit', folderController.editFolderGet);
folderRouter.post('/:id/edit', folderController.editFolderPost);
folderRouter.post('/:id/delete', folderController.deleteFolder);
folderRouter.post('/:id/share', folderController.createShareLink);
folderRouter.post('/:id/share/:linkId/delete', folderController.deleteShareLink);

export default folderRouter;
