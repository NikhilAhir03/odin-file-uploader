import { Router } from 'express';
import * as shareController from '../controllers/shareController.js';

// Public pages for shared folders. No login needed.
const shareRouter = Router();

shareRouter.get('/:linkId', shareController.showSharedFolder);
shareRouter.get('/:linkId/files/:fileId/download', shareController.downloadSharedFile);

export default shareRouter;
