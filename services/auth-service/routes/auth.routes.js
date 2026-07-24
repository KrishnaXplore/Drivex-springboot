const express = require('express');
const { z } = require('zod');
const authController = require('../controllers/auth.controller');
const validate = require('../middlewares/validate.middleware');
const { authSchema } = require('../validators/auth.validator');

const router = express.Router();

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required')
});

router.post('/register', validate(authSchema), authController.register);
router.post('/login', validate(authSchema), authController.login);
router.post('/refresh', validate(refreshSchema), authController.refresh);
router.get('/verify', authController.verify);

module.exports = router;
