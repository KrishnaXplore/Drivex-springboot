import api from './axios';

/*
 * Auth API Client
 *
 * Backend contract (auth-service):
 *   POST /auth/register  →  { email, password }         → { message, user: { id, email, created_at } }
 *   POST /auth/login     →  { email, password }         → { accessToken, refreshToken }
 *   POST /auth/refresh   →  { refreshToken }            → { accessToken }
 *   GET  /auth/verify    →  Authorization: Bearer <jwt> → { userId, email }
 */
export const authAPI = {
  register: async (email, password) => {
    const { data } = await api.post('/auth/register', { email, password });
    return data;
  },

  login: async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password });
    return data;
  },

  refresh: async (refreshToken) => {
    const { data } = await api.post('/auth/refresh', { refreshToken });
    return data;
  },

  verify: async () => {
    const { data } = await api.get('/auth/verify');
    return data;
  },
};
