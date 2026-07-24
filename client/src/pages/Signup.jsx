import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { authAPI } from '../api/auth';

/*
 * Signup Page — Google Accounts Style
 *
 * Backend contract:
 *   POST /api/auth/register { email, password } → { message, user: { id, email, created_at } }
 *   (Then auto-login after successful registration)
 */
export default function Signup() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }

    setIsLoading(true);
    try {
      // Step 1: Register
      await authAPI.register(email, password);
      // Step 2: Auto-login after successful registration
      const { accessToken, refreshToken } = await authAPI.login(email, password);
      login(accessToken, refreshToken);
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.error || 'Registration failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-surface-dim p-6">
      <div className="card elevation-1 w-full max-w-[420px]">

        {/* Header */}
        <div className="text-center mb-8">
          <svg width="48" height="48" viewBox="0 0 87.3 78" className="mx-auto mb-4">
            <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
            <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0-1.2 4.5h27.5z" fill="#00ac47"/>
            <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.8 9.6z" fill="#ea4335"/>
            <path d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
            <path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h22.5z" fill="#2684fc"/>
            <path d="M73.4 26.5 60.65 4.5c-.8-1.4-1.95-2.5-3.3-3.3L43.6 25l16.2 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
          </svg>
          <h1 className="text-2xl font-normal text-on-surface mb-1">Create your account</h1>
          <p className="text-sm text-on-surface-variant">to continue to DriveX</p>
        </div>

        {/* Error banner */}
        {error && <div className="toast toast-error mb-6">{error}</div>}

        {/* Form */}
        <form onSubmit={handleSubmit}>
          <div className="mb-5">
            <label htmlFor="signup-email" className="block text-sm text-on-surface-variant mb-2">Email</label>
            <input
              id="signup-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              className="field-input"
              placeholder="you@example.com"
            />
          </div>

          <div className="mb-5">
            <label htmlFor="signup-password" className="block text-sm text-on-surface-variant mb-2">Password</label>
            <input
              id="signup-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              autoComplete="new-password"
              className="field-input"
              placeholder="At least 6 characters"
            />
          </div>

          <div className="mb-2">
            <label htmlFor="signup-confirm" className="block text-sm text-on-surface-variant mb-2">Confirm password</label>
            <input
              id="signup-confirm"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={6}
              autoComplete="new-password"
              className="field-input"
              placeholder="Re-enter your password"
            />
          </div>

          <div className="flex items-center justify-between mt-10">
            <Link to="/login" className="btn-text">Sign in instead</Link>
            <button type="submit" disabled={isLoading} className="btn-filled min-w-[100px]">
              {isLoading ? <div className="spinner spinner-sm spinner-white" /> : 'Create'}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
}
