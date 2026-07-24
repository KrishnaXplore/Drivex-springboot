const db = require('../config/db');

class FolderModel {
  async createFolder(userId, name, parentId = null) {
    const result = await db.query(
      `INSERT INTO folders (user_id, name, parent_id)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [userId, name, parentId]
    );
    return result.rows[0];
  }

  async getFolderById(folderId, userId) {
    const result = await db.query(
      `SELECT * FROM folders WHERE id = $1 AND user_id = $2`,
      [folderId, userId]
    );
    return result.rows[0];
  }

  async listSubfolders(userId, parentId = null) {
    let result;
    if (parentId === null || parentId === 'root') {
      result = await db.query(
        `SELECT * FROM folders WHERE user_id = $1 AND parent_id IS NULL ORDER BY name ASC`,
        [userId]
      );
    } else {
      result = await db.query(
        `SELECT * FROM folders WHERE user_id = $1 AND parent_id = $2 ORDER BY name ASC`,
        [userId, parentId]
      );
    }
    return result.rows;
  }

  // Returns storage_keys of all files inside this folder (for S3 cleanup before cascade delete)
  async getFileStorageKeysInFolder(folderId, userId) {
    // Root of the recursion is scoped to the owner so a user can never target another
    // user's objects. A bounded depth guards against pathological nesting turning this
    // into a long-running query that holds a DB connection.
    const result = await db.query(
      `WITH RECURSIVE folder_tree AS (
         SELECT id, 1 AS depth FROM folders WHERE id = $1 AND user_id = $2
         UNION ALL
         SELECT f.id, ft.depth + 1 FROM folders f
           JOIN folder_tree ft ON f.parent_id = ft.id
           WHERE ft.depth < 100
       )
       SELECT storage_key FROM files WHERE folder_id IN (SELECT id FROM folder_tree)`,
      [folderId, userId]
    );
    return result.rows.map(r => r.storage_key);
  }

  // Distinct committed objects (storage_key + size) owned by userId anywhere in this
  // folder subtree — captured BEFORE a cascade delete so storage can be reconciled.
  async getUserObjectsInFolderTree(folderId, userId) {
    const result = await db.query(
      `WITH RECURSIVE folder_tree AS (
         SELECT id, 1 AS depth FROM folders WHERE id = $1 AND user_id = $2
         UNION ALL
         SELECT f.id, ft.depth + 1 FROM folders f
           JOIN folder_tree ft ON f.parent_id = ft.id
           WHERE ft.depth < 100
       )
       SELECT DISTINCT ON (storage_key) storage_key, size_bytes
       FROM files
       WHERE user_id = $2 AND status = 'committed' AND folder_id IN (SELECT id FROM folder_tree)
       ORDER BY storage_key, id`,
      [folderId, userId]
    );
    return result.rows;
  }

  async deleteFolder(folderId, userId) {
    const result = await db.query(
      `DELETE FROM folders WHERE id = $1 AND user_id = $2 RETURNING *`,
      [folderId, userId]
    );
    return result.rows[0];
  }

  async renameFolder(folderId, userId, newName) {
    const result = await db.query(
      `UPDATE folders SET name = $1 WHERE id = $2 AND user_id = $3 RETURNING *`,
      [newName, folderId, userId]
    );
    return result.rows[0];
  }
}

module.exports = new FolderModel();
