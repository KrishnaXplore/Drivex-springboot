import api from './axios';
import axios from 'axios';

export const fileAPI = {
  initUpload: async (payload) => {
    // payload: { name, sizeBytes, mimeType, contentHash, folderId }
    const response = await api.post('/files/upload/init', payload);
    return response.data;
  },
  
  completeUpload: async (payload) => {
    // payload: { fileId, uploadId, storageKey, parts }
    const response = await api.post('/files/upload/complete', payload);
    return response.data;
  },

  getDownloadUrl: async (fileId) => {
    const response = await api.get(`/files/download/${fileId}`);
    return response.data.url;
  },

  refreshUploadUrls: async ({ uploadId, storageKey, totalParts }) => {
    const response = await api.post('/files/upload/refresh-urls', { uploadId, storageKey, totalParts });
    return response.data.presignedUrls;
  },

  listUploadedParts: async ({ uploadId, storageKey }) => {
    const response = await api.post('/files/upload/list-parts', { uploadId, storageKey });
    return response.data.parts;
  },

  abortUpload: async ({ uploadId, storageKey }) => {
    await api.post('/files/upload/abort', { uploadId, storageKey });
  },

  uploadPartToS3: async (presignedUrl, chunkBlob, onProgress, signal) => {
    const response = await axios.put(presignedUrl, chunkBlob, {
      headers: { 'Content-Type': 'application/octet-stream' },
      signal,
onUploadProgress: onProgress
        ? (e) => onProgress(e.loaded, e.total ?? chunkBlob.size)
        : undefined,
    });

    const etag = response.headers.etag || response.headers.ETag;
    if (!etag) throw new Error('No ETag received from S3');

    return etag.replace(/"/g, '');
  }
};
