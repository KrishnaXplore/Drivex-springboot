const express = require('express');
const { z } = require('zod');
const validate = require('../middlewares/validate.middleware');
const fileController = require('../controllers/file.controller');
const authMiddleware = require('../middlewares/auth.middleware');

const router = express.Router();

const { initUploadSchema, completeUploadSchema } = require('../validators/file.validator');

router.use(authMiddleware);
router.post('/upload/init', validate(initUploadSchema), fileController.initUpload);
router.post('/upload/complete', validate(completeUploadSchema), fileController.completeUpload);
router.post('/upload/abort', fileController.abortUpload);
router.post('/upload/refresh-urls', fileController.refreshUploadUrls);
router.post('/upload/list-parts', fileController.listUploadedParts);
router.get('/download/:fileId', fileController.getDownloadUrl);

module.exports = router;
