const metadataService = require('../services/metadata.service');

class MetadataController {
  async getFileByHash(req, res, next) {
    try {
      const { hash } = req.params;
      const file = await metadataService.getFileByHash(hash);
      if (!file) {
        return res.status(404).json({ error: 'File not found' });
      }
      res.status(200).json(file);
    } catch (error) {
      next(error);
    }
  }

  async getFileById(req, res, next) {
    try {
      const { id } = req.params;
      const userId = req.user.id;
      const file = await metadataService.getFileById(id, userId);
      res.status(200).json(file);
    } catch (error) {
      if (error.message === 'File not found') {
        error.status = 404;
      }
      next(error);
    }
  }

  async createFile(req, res, next) {
    try {
      const { name, sizeBytes, mimeType, contentHash, storageKey, folderId } = req.body;
      const userId = req.user.id;
      
      const file = await metadataService.createFile(userId, name, sizeBytes, mimeType, contentHash, storageKey, folderId);
      res.status(201).json(file);
    } catch (error) {
      next(error);
    }
  }

  async commitFile(req, res, next) {
    try {
      const fileId = req.params.id;
      const userId = req.user.id;
      
      const file = await metadataService.commitFile(userId, fileId);
      res.status(200).json(file);
    } catch (error) {
      if (error.message === 'File not found or already committed') {
        error.status = 404;
      }
      next(error);
    }
  }

  async listFilesInFolder(req, res, next) {
    try {
      const { folderId } = req.params;
      const userId = req.user.id;
      
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const offset = (page - 1) * limit;

      const files = await metadataService.listFilesInFolder(userId, folderId, limit, offset);
      res.status(200).json({
        page,
        limit,
        data: files
      });
    } catch (error) {
      next(error);
    }
  }

  async deleteFile(req, res, next) {
    try {
      const { id } = req.params;
      const userId = req.user.id;
      const file = await metadataService.deleteFile(userId, id);
      res.status(200).json({ message: 'File deleted', file });
    } catch (error) {
      if (error.message === 'File not found') error.status = 404;
      next(error);
    }
  }

  async searchFiles(req, res, next) {
    try {
      const { q } = req.query;
      const userId = req.user.id;
      
      if (!q) {
        return res.status(400).json({ error: 'Search query "q" is required' });
      }
      
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
      const offset = (page - 1) * limit;

      const files = await metadataService.searchFiles(userId, q, limit, offset);
      res.status(200).json({
        page,
        limit,
        data: files
      });
    } catch (error) {
      next(error);
    }
  }

  async getStorageUsage(req, res, next) {
    try {
      const userId = req.user.id;
      const storageUsed = await metadataService.getStorageUsage(userId);
      res.status(200).json({ storageUsed });
    } catch (error) {
      next(error);
    }
  }

  // ── Folder Handlers ──────────────────────────────────────

  async createFolder(req, res, next) {
    try {
      const { name, parentId } = req.body;
      const userId = req.user.id;

      if (!name || !name.trim()) {
        return res.status(400).json({ error: 'Folder name is required' });
      }

      const folder = await metadataService.createFolder(userId, name.trim(), parentId || null);
      res.status(201).json(folder);
    } catch (error) {
      next(error);
    }
  }

  async listSubfolders(req, res, next) {
    try {
      const { parentId } = req.params;
      const userId = req.user.id;

      const folders = await metadataService.listSubfolders(userId, parentId);
      res.status(200).json({ data: folders });
    } catch (error) {
      next(error);
    }
  }

  async deleteFolder(req, res, next) {
    try {
      const folderId = req.params.id;
      const userId = req.user.id;

      const folder = await metadataService.deleteFolder(folderId, userId);
      res.status(200).json({ message: 'Folder deleted', folder });
    } catch (error) {
      if (error.message === 'Folder not found') {
        error.status = 404;
      }
      next(error);
    }
  }
}

module.exports = new MetadataController();
