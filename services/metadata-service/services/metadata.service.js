const FileModel = require('../models/file.model');
const FolderModel = require('../models/folder.model');
const Redis = require('ioredis');
const rabbitmq = require('../config/rabbitmq');
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

class MetadataService {
  async createFile(userId, name, sizeBytes, mimeType, contentHash, storageKey, folderId = null) {
    return await FileModel.createFile(userId, name, sizeBytes, mimeType, contentHash, storageKey, folderId);
  }

  async getFileByHash(contentHash) {
    return await FileModel.findByHash(contentHash);
  }

  async getFileById(fileId, userId) {
    const file = await FileModel.getFileById(fileId, userId);
    if (!file) throw new Error('File not found');
    return file;
  }

  async commitFile(userId, fileId) {
    const rows = await FileModel.commitFile(fileId, userId);

    if (rows.length === 0) {
      throw new Error('File not found or already committed');
    }

    const file = rows[0];
    const fId = file.folder_id || 'root';
    // Must match the key format used in listFilesInFolder
    const cacheKey = `user:${userId}:folder:${fId}:contents`;
    try {
      await redis.del(cacheKey);
    } catch (err) {
      console.error('Redis DEL failed on commit (stale cache possible):', err.message);
    }

    // Reference-counted storage accounting: count physical bytes only the FIRST time
    // this user commits a file for a given storage_key. A deduplicated copy (same user,
    // same storage_key already committed) adds no physical bytes and must not be counted.
    try {
      const refs = await FileModel.countUserCommittedRefs(file.storage_key, userId);
      if (refs === 1) {
        await this._adjustStorage(userId, Number(file.size_bytes));
      }
    } catch (err) {
      console.error('storage_used increment check failed:', err.message);
    }

    return file;
  }

  async listFilesInFolder(userId, folderId, limit = 50, offset = 0) {
    const fId = folderId && folderId !== 'root' ? folderId : 'root';
    // Include userId in cache key to prevent cross-user data leakage
    const cacheKey = `user:${userId}:folder:${fId}:contents`;

    // Cache read is best-effort: a Redis outage must not take down reads.
    try {
      const cached = await redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (err) {
      console.error('Redis GET failed, serving from DB:', err.message);
    }

    let files;
    if (fId === 'root') {
      files = await FileModel.listRootFiles(userId, limit, offset);
    } else {
      files = await FileModel.listFolderFiles(userId, fId, limit, offset);
    }

    try {
      await redis.set(cacheKey, JSON.stringify(files), 'EX', 3600); // 1hr TTL
    } catch (err) {
      console.error('Redis SET failed, skipping cache write:', err.message);
    }

    return files;
  }

  async deleteFile(userId, fileId) {
    const file = await FileModel.deleteFile(fileId, userId);
    if (!file) throw new Error('File not found');
    // Invalidate the folder's cache (best-effort)
    const fId = file.folder_id || 'root';
    try {
      await redis.del(`user:${userId}:folder:${fId}:contents`);
    } catch (err) {
      console.error('Redis DEL failed on delete (stale cache possible):', err.message);
    }

    // Reference-counted accounting: free the object's bytes only when this user drops
    // their LAST committed reference to it. Deduplicated copies keep it alive; staging
    // files were never counted, so never decrement for them.
    if (file.status === 'committed') {
      try {
        const refs = await FileModel.countUserCommittedRefs(file.storage_key, userId);
        if (refs === 0) {
          await this._adjustStorage(userId, -Number(file.size_bytes));
        }
      } catch (err) {
        console.error('storage_used decrement check failed:', err.message);
      }
    }

    return file;
  }

  async searchFiles(userId, query, limit = 50, offset = 0) {
    return await FileModel.searchFiles(userId, query, limit, offset);
  }

  // ── Folder Operations ──────────────────────────────────────

  async createFolder(userId, name, parentId = null) {
    return await FolderModel.createFolder(userId, name, parentId);
  }

  async listSubfolders(userId, parentId = null) {
    return await FolderModel.listSubfolders(userId, parentId);
  }

  async getFolderById(folderId, userId) {
    return await FolderModel.getFolderById(folderId, userId);
  }

  async deleteFolder(folderId, userId) {
    // Collect storage_keys of all files in this folder tree BEFORE cascade delete wipes them.
    // Scoped to userId so one user can never enumerate/target another user's objects.
    const storageKeys = await FolderModel.getFileStorageKeysInFolder(folderId, userId);
    // Capture the user's committed objects (key + size) up front for storage accounting.
    const userObjects = await FolderModel.getUserObjectsInFolderTree(folderId, userId);

    const folder = await FolderModel.deleteFolder(folderId, userId);
    if (!folder) {
      throw new Error('Folder not found');
    }

    // Deduplication means several files can share one storage_key. After the cascade
    // delete, only physically remove S3 objects that NO surviving file still references —
    // otherwise deleting this folder would break another (possibly another user's) file.
    if (storageKeys.length > 0) {
      const orphanedKeys = await FileModel.filterUnreferencedKeys(storageKeys);
      if (orphanedKeys.length > 0) {
        rabbitmq.publishEvent('folder.deleted', { folderId, storageKeys: orphanedKeys }).catch(() => {});
      }
    }

    // Storage accounting: free bytes for objects this USER no longer references at all
    // after the delete (an object still referenced by a file outside the folder stays counted).
    if (userObjects.length > 0) {
      try {
        const keys = userObjects.map((o) => o.storage_key);
        const nowUnreferenced = new Set(await FileModel.filterUserUnreferencedKeys(keys, userId));
        const freedBytes = userObjects
          .filter((o) => nowUnreferenced.has(o.storage_key))
          .reduce((sum, o) => sum + Number(o.size_bytes), 0);
        if (freedBytes > 0) await this._adjustStorage(userId, -freedBytes);
      } catch (err) {
        console.error('storage_used folder-delete decrement failed:', err.message);
      }
    }

    return folder;
  }

  // ── Storage accounting helpers ─────────────────────────────

  // Apply a signed byte delta to the user's cached storage counter. Best-effort
  // (a Redis outage is tolerated) and clamped at zero to survive any drift.
  async _adjustStorage(userId, deltaBytes) {
    if (!deltaBytes) return;
    try {
      const key = `user:${userId}:metadata`;
      const newVal = await redis.hincrby(key, 'storage_used', deltaBytes);
      if (newVal < 0) await redis.hset(key, 'storage_used', 0);
    } catch (err) {
      console.error('storage_used adjust failed (counter may drift until recompute):', err.message);
    }
  }

  // Returns the user's physical storage usage in bytes. Reads the fast Redis counter,
  // and falls back to an authoritative recompute from the DB when the counter is cold —
  // self-healing after a fresh deploy or a Redis outage that dropped an increment.
  async getStorageUsage(userId) {
    const key = `user:${userId}:metadata`;
    try {
      const cached = await redis.hget(key, 'storage_used');
      if (cached !== null && cached !== undefined) return Number(cached);
    } catch (err) {
      console.error('Redis HGET failed, recomputing storage from DB:', err.message);
    }
    const used = await FileModel.computeStorageUsed(userId);
    try {
      await redis.hset(key, 'storage_used', used);
    } catch { /* best-effort cache warm */ }
    return used;
  }
}

module.exports = new MetadataService();
