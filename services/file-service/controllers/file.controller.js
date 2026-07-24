const fileService = require('../services/file.service');

class FileController {
  async initUpload(req, res, next) {
    try {
      const { name, sizeBytes, mimeType, contentHash, folderId, chunkSize } = req.body;
      const userId = req.user.id;

      const result = await fileService.initUpload(userId, name, sizeBytes, mimeType, contentHash, folderId, chunkSize);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }

  async completeUpload(req, res, next) {
    try {
      const { fileId, uploadId, storageKey, parts } = req.body;
      const userId = req.user.id;

      const file = await fileService.completeUpload(userId, fileId, uploadId, storageKey, parts);

      // Track bytes uploaded for Grafana throughput panel
      if (file && file.size_bytes) {
        req.app.locals.uploadBytesCounter.inc(file.size_bytes);
      }

      res.status(200).json(file);
    } catch (error) {
      next(error);
    }
  }

  async abortUpload(req, res, next) {
    try {
      const { uploadId, storageKey } = req.body;
      if (!uploadId || !storageKey) {
        return res.status(400).json({ error: 'uploadId and storageKey are required' });
      }
      await fileService.abortUpload(uploadId, storageKey);
      res.status(200).json({ message: 'Upload aborted' });
    } catch (error) {
      next(error);
    }
  }

  async refreshUploadUrls(req, res, next) {
    try {
      const { uploadId, storageKey, totalParts } = req.body;
      const urls = await fileService.refreshUploadUrls(uploadId, storageKey, totalParts);
      res.status(200).json({ presignedUrls: urls });
    } catch (error) {
      next(error);
    }
  }

  async listUploadedParts(req, res, next) {
    try {
      const { uploadId, storageKey } = req.body;
      const parts = await fileService.listUploadedParts(uploadId, storageKey);
      res.status(200).json({ parts });
    } catch (error) {
      next(error);
    }
  }

  async getDownloadUrl(req, res, next) {
    try {
      const { fileId } = req.params;
      const userId = req.user.id;
      const url = await fileService.getDownloadUrl(userId, fileId);
      res.status(200).json(url);
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new FileController();
