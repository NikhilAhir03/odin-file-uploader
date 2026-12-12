import { Router } from 'express';
import * as fileController from '../controllers/fileController.js';
import { requireLogin } from '../controllers/helpers.js';

const fileRouter = Router();

fileRouter.use(requireLogin);

fileRouter.post('/', fileController.uploadFile);
fileRouter.get('/:id', fileController.showFile);
fileRouter.get('/:id/download', fileController.downloadFile);
fileRouter.post('/:id/move', fileController.moveFile);
fileRouter.post('/:id/delete', fileController.deleteFile);

export default fileRouter;
