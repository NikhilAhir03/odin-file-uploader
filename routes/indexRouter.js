import { Router } from 'express';
import * as authController from '../controllers/authController.js';
import * as fileController from '../controllers/fileController.js';
import { redirectIfLoggedIn } from '../controllers/helpers.js';

const indexRouter = Router();

indexRouter.get('/', (req, res, next) => {
  if (req.isAuthenticated()) return fileController.home(req, res, next);
  return res.render('index', { title: 'A tidy home for your files' });
});

indexRouter.get('/sign-up', redirectIfLoggedIn, authController.signUpGet);
indexRouter.post('/sign-up', redirectIfLoggedIn, authController.signUpPost);
indexRouter.get('/log-in', redirectIfLoggedIn, authController.logInGet);
indexRouter.post('/log-in', redirectIfLoggedIn, authController.logInPost);
indexRouter.post('/log-out', authController.logOutPost);

export default indexRouter;
