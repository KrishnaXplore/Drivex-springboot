const db = require('../config/db');

class FileModel {
  async createFile(userId, name, sizeBytes, mimeType, contentHash, storageKey, folderId = null) {
    const result = await db.query(
      `INSERT INTO files (user_id, folder_id, name, size_bytes, mime_type, content_hash, storage_key, status) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'staging') 
       RETURNING *`,
      [userId, folderId, name, sizeBytes, mimeType, contentHash, storageKey]
    );
    return result.rows[0];
  }

  async findByHash(contentHash) {
    const result = await db.query(
      `SELECT * FROM files WHERE content_hash = $1 AND status = 'committed' LIMIT 1`,
      [contentHash]
    );
    return result.rows[0];
  }

  async getFileById(fileId, userId) {
    const result = await db.query(
      `SELECT * FROM files WHERE id = $1 AND user_id = $2 AND status = 'committed'`,
      [fileId, userId]
    );
    return result.rows[0];
  }

  async commitFile(fileId, userId) {
    const result = await db.query(
      `UPDATE files 
       SET status = 'committed' 
       WHERE id = $1 AND user_id = $2 AND status = 'staging'
       RETURNING *`,
      [fileId, userId]
    );
    return result.rows;
  }

  async listRootFiles(userId, limit, offset) {
    const result = await db.query(
      `SELECT * FROM files WHERE user_id = $1 AND folder_id IS NULL AND status = 'committed' ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );
    return result.rows;
  }

  async listFolderFiles(userId, folderId, limit, offset) {
    const result = await db.query(
      `SELECT * FROM files WHERE user_id = $1 AND folder_id = $2 AND status = 'committed' ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
      [userId, folderId, limit, offset]
    );
    return result.rows;
  }

  async deleteFile(fileId, userId) {
    const result = await db.query(
      `DELETE FROM files WHERE id = $1 AND user_id = $2 RETURNING *`,
      [fileId, userId]
    );
    return result.rows[0];
  }

  // Given a list of storage_keys, returns the subset that NO file still references —
  // i.e. objects that are safe to physically delete from S3. Used after a folder
  // cascade delete so deduplicated objects shared with surviving files are kept.
  async filterUnreferencedKeys(storageKeys) {
    const unique = [...new Set(storageKeys)];
    if (unique.length === 0) return [];
    const result = await db.query(
      `SELECT DISTINCT storage_key FROM files WHERE storage_key = ANY($1)`,
      [unique]
    );
    const stillReferenced = new Set(result.rows.map(r => r.storage_key));
    return unique.filter(k => !stillReferenced.has(k));
  }

  // Number of this user's COMMITTED files referencing a storage_key — the basis for
  // per-user reference counting of physical storage.
  async countUserCommittedRefs(storageKey, userId) {
    const result = await db.query(
      `SELECT COUNT(*)::int AS c FROM files WHERE storage_key = $1 AND user_id = $2 AND status = 'committed'`,
      [storageKey, userId]
    );
    return result.rows[0].c;
  }

  // Of the given storage_keys, returns those this user has NO committed reference to —
  // i.e. the user's usage no longer includes them, so their bytes can be freed.
  async filterUserUnreferencedKeys(storageKeys, userId) {
    const unique = [...new Set(storageKeys)];
    if (unique.length === 0) return [];
    const result = await db.query(
      `SELECT DISTINCT storage_key FROM files WHERE user_id = $1 AND status = 'committed' AND storage_key = ANY($2)`,
      [userId, unique]
    );
    const stillReferenced = new Set(result.rows.map(r => r.storage_key));
    return unique.filter(k => !stillReferenced.has(k));
  }

  // Authoritative per-user physical usage: sum of size over DISTINCT storage_key.
  // Used to (re)build the Redis counter from ground truth.
  async computeStorageUsed(userId) {
    const result = await db.query(
      `SELECT COALESCE(SUM(size_bytes), 0) AS used FROM (
         SELECT DISTINCT ON (storage_key) size_bytes
         FROM files
         WHERE user_id = $1 AND status = 'committed'
         ORDER BY storage_key, id
       ) t`,
      [userId]
    );
    return Number(result.rows[0].used);
  }

  async searchFiles(userId, query, limit, offset) {
    const result = await db.query(
      `SELECT * FROM files
       WHERE user_id = $1 AND name ILIKE $2 AND status = 'committed'
       ORDER BY created_at DESC
       LIMIT $3 OFFSET $4`,
      [userId, `%${query}%`, limit, offset]
    );
    return result.rows;
  }
}

module.exports = new FileModel();
