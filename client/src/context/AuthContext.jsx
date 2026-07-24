import { createContext, useState, useEffect, useContext, useCallback } from 'react';

/*
 * AuthContext — Global Authentication State
 *
 * State:
 *   user: { userId, email } | null
 *   isAuthenticated: boolean
 *   loading: boolean (true while re-hydrating from localStorage)
 *
 * The backend login returns: { accessToken, refreshToken }
 * The JWT payload contains: { userId, email }
 *
 * On mount, if a token exists, we decode the payload (base64) to restore the user state
 * without making a network request. The token is verified server-side on every API call.
 */
const AuthContext = createContext(null);

function decodeJwtPayload(token) {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Re-hydrate user from stored token on mount
  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    if (token) {
      const payload = decodeJwtPayload(token);
      if (payload && payload.userId) {
        setUser({ userId: payload.userId, email: payload.email });
      }
    }
    setLoading(false);
  }, []);

  // Listen for 401 events from the axios interceptor
  useEffect(() => {
    const handleUnauthorized = () => {
      setUser(null);
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, []);

  const login = useCallback((accessToken, refreshToken) => {
    localStorage.setItem('accessToken', accessToken);
    if (refreshToken) {
      localStorage.setItem('refreshToken', refreshToken);
    }
    const payload = decodeJwtPayload(accessToken);
    setUser(payload ? { userId: payload.userId, email: payload.email } : { email: 'User' });
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: !!user, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
