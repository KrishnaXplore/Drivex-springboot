const express = require('express');
const { z } = require('zod');
const metadataController = require('../controllers/metadata.controller');
const validate = require('../middlewares/validate.middleware');

const { fileSchema } = require('../validators/metadata.validator');

const router = express.Router();

router.get('/storage', metadataController.getStorageUsage);

// Static routes MUST come before parameterized routes (/files/:id would swallow /files/search)
router.get('/files/hash/:hash', metadataController.getFileByHash);
router.get('/files/search', metadataController.searchFiles);
router.get('/files/:id', metadataController.getFileById);
router.post('/files', validate(fileSchema), metadataController.createFile);
router.patch('/files/:id/commit', metadataController.commitFile);
router.delete('/files/:id', metadataController.deleteFile);
router.get('/folders/:folderId/files', metadataController.listFilesInFolder);

// Folder CRUD
router.post('/folders', metadataController.createFolder);
router.get('/folders/:parentId/subfolders', metadataController.listSubfolders);
router.delete('/folders/:id', metadataController.deleteFolder);

module.exports = router;
