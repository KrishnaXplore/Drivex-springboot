import api from './axios';

export const buildShareUrl = (token) => `${window.location.origin}/?shareToken=${token}`;

export const sharingAPI = {
  createShare: async ({
    resourceType,
    resourceId,
    sharedWithUserId = null,
    permission = 'VIEW',
    expiresAt = null,
  }) => {
    const payload = { resourceType, resourceId, permission };
    if (sharedWithUserId !== null && sharedWithUserId !== '' && sharedWithUserId !== undefined) {
      payload.sharedWithUserId = Number(sharedWithUserId);
    }
    if (expiresAt) {
      payload.expiresAt = expiresAt;
    }
    const { data } = await api.post('/sharing/shares', payload);
    return data;
  },

  listSharedByMe: async () => {
    const { data } = await api.get('/sharing/shares/by-me');
    return data;
  },

  listSharedWithMe: async () => {
    const { data } = await api.get('/sharing/shares/shared-with-me');
    return data;
  },

  resolveShareLink: async (token) => {
    const { data } = await api.get(`/sharing/links/${encodeURIComponent(token.trim())}`);
    return data;
  },

  revokeShare: async (shareId) => {
    const { data } = await api.delete(`/sharing/shares/${shareId}`);
    return data;
  },
};
