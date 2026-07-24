import api from './axios';

/*
 * Metadata API Client
 *
 * Backend contract (metadata-service, proxied via gateway as /api/metadata):
 *   GET /metadata/folders/:folderId/files?page=&limit= → { page, limit, data: [ file rows ] }
 *   GET /metadata/files/search?q=&page=&limit=         → { page, limit, data: [ file rows ] }
 *
 * File row shape (from Postgres):
 *   { id, user_id, folder_id, name, size_bytes, mime_type, content_hash, storage_key, status, created_at }
 */
export const metadataAPI = {
  getFolderContents: async (folderId = 'root', page = 1, limit = 50) => {
    const { data } = await api.get(`/metadata/folders/${folderId}/files`, {
      params: { page, limit },
    });
    return data; // { page, limit, data: [...] }
  },

  searchFiles: async (query, page = 1, limit = 50) => {
    const { data } = await api.get('/metadata/files/search', {
      params: { q: query, page, limit },
    });
    return data; // { page, limit, data: [...] }
  },

  createFolder: async (name, parentId = null) => {
    const { data } = await api.post('/metadata/folders', { name, parentId });
    return data;
  },

  listSubfolders: async (parentId = 'root') => {
    const { data } = await api.get(`/metadata/folders/${parentId}/subfolders`);
    return data;
  },

  deleteFolder: async (id) => {
    const { data } = await api.delete(`/metadata/folders/${id}`);
    return data;
  },

  deleteFile: async (id) => {
    const { data } = await api.delete(`/metadata/files/${id}`);
    return data;
  },
};
