import { useState, useEffect, useCallback } from 'react';
import { Share2, Link2, UserPlus, Copy, Check, Trash2, X, Shield, Clock } from 'lucide-react';
import { sharingAPI, buildShareUrl } from '../api/sharing';

const EXPIRY_OPTIONS = [
  { label: 'No expiration', value: 'none' },
  { label: '24 hours', value: '24h' },
  { label: '7 days', value: '7d' },
  { label: '30 days', value: '30d' },
];

const computeExpiresAt = (expiryKey) => {
  const now = Date.now();
  if (expiryKey === '24h') return new Date(now + 24 * 60 * 60 * 1000).toISOString();
  if (expiryKey === '7d') return new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();
  if (expiryKey === '30d') return new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
  return null;
};

export default function ShareModal({ resource, onClose, addToast, onSharesChanged }) {
  const [mode, setMode] = useState('link'); // 'link' | 'user'
  const [sharedWithUserId, setSharedWithUserId] = useState('');
  const [permission, setPermission] = useState('VIEW');
  const [expiry, setExpiry] = useState('none');
  const [submitting, setSubmitting] = useState(false);
  const [loadingShares, setLoadingShares] = useState(true);
  const [existingShares, setExistingShares] = useState([]);
  const [copiedId, setCopiedId] = useState(null);

  const loadResourceShares = useCallback(async () => {
    setLoadingShares(true);
    try {
      const res = await sharingAPI.listSharedByMe();
      const all = res?.data || [];
      setExistingShares(
        all.filter(
          (s) => s.resourceType === resource.resourceType && Number(s.resourceId) === Number(resource.resourceId)
        )
      );
    } catch (err) {
      addToast('Failed to load existing shares: ' + (err.response?.data?.message || err.message), 'error');
    } finally {
      setLoadingShares(false);
    }
  }, [resource.resourceId, resource.resourceType, addToast]);

  useEffect(() => {
    loadResourceShares();
  }, [loadResourceShares]);

  const handleCopy = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      addToast('Share link copied to clipboard', 'success');
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      addToast('Copy failed — please copy the link manually', 'error');
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (mode === 'user') {
      const parsedId = Number(sharedWithUserId);
      if (!Number.isInteger(parsedId) || parsedId <= 0) {
        addToast('Enter a valid numeric recipient User ID', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      const created = await sharingAPI.createShare({
        resourceType: resource.resourceType,
        resourceId: resource.resourceId,
        sharedWithUserId: mode === 'user' ? Number(sharedWithUserId) : null,
        permission,
        expiresAt: computeExpiresAt(expiry),
      });
      addToast(
        created.shareToken
          ? 'Public share link created'
          : `Shared with User #${created.sharedWithUserId}`,
        'success'
      );
      setSharedWithUserId('');
      await loadResourceShares();
      if (onSharesChanged) onSharesChanged();
    } catch (err) {
      addToast('Failed to share: ' + (err.response?.data?.message || err.message), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (shareId) => {
    try {
      await sharingAPI.revokeShare(shareId);
      addToast('Share revoked', 'success');
      await loadResourceShares();
      if (onSharesChanged) onSharesChanged();
    } catch (err) {
      addToast('Failed to revoke share: ' + (err.response?.data?.message || err.message), 'error');
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 120 }}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff',
          borderRadius: '16px',
          padding: '24px',
          width: '92%',
          maxWidth: '520px',
          maxHeight: '90vh',
          overflowY: 'auto',
          boxShadow: '0 8px 32px rgba(0,0,0,0.2)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div style={{
              width: '36px', height: '36px', borderRadius: '10px',
              background: '#e8f0fe', color: '#1967d2',
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              <Share2 size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ fontSize: '18px', fontWeight: 500, color: '#202124', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Share "{resource.name}"
              </h2>
              <div style={{ fontSize: '12px', color: '#5f6368', textTransform: 'capitalize' }}>
                {resource.resourceType} #{resource.resourceId}
              </div>
            </div>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} title="Close">
            <X size={20} color="#5f6368" />
          </button>
        </div>

        {/* Mode tabs */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', background: '#f1f3f4', padding: '4px', borderRadius: '10px' }}>
          <button
            type="button"
            onClick={() => setMode('link')}
            style={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
              padding: '8px 12px', borderRadius: '8px', fontSize: '13px', fontWeight: 500,
              background: mode === 'link' ? '#fff' : 'transparent',
              color: mode === 'link' ? '#1967d2' : '#5f6368',
              boxShadow: mode === 'link' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <Link2 size={15} /> Public link
          </button>
          <button
            type="button"
            onClick={() => setMode('user')}
            style={{
              flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
              padding: '8px 12px', borderRadius: '8px', fontSize: '13px', fontWeight: 500,
              background: mode === 'user' ? '#fff' : 'transparent',
              color: mode === 'user' ? '#1967d2' : '#5f6368',
              boxShadow: mode === 'user' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
            }}
          >
            <UserPlus size={15} /> Share with user
          </button>
        </div>

        {/* Create form */}
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '20px' }}>
          {mode === 'user' && (
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 500, color: '#5f6368', marginBottom: '6px' }}>
                Recipient User ID
              </label>
              <input
                type="number"
                min="1"
                className="field-input"
                placeholder="Enter recipient user ID (e.g. 2)"
                value={sharedWithUserId}
                onChange={(e) => setSharedWithUserId(e.target.value)}
                required
              />
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 500, color: '#5f6368', marginBottom: '6px' }}>
                <Shield size={13} /> Permission
              </label>
              <select
                className="field-input"
                value={permission}
                onChange={(e) => setPermission(e.target.value)}
              >
                <option value="VIEW">VIEW (Read only)</option>
                <option value="EDIT">EDIT (Can edit)</option>
              </select>
            </div>
            <div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 500, color: '#5f6368', marginBottom: '6px' }}>
                <Clock size={13} /> Expires
              </label>
              <select
                className="field-input"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            className="btn-filled"
            disabled={submitting}
            style={{ width: '100%' }}
          >
            {submitting ? 'Creating...' : mode === 'link' ? 'Generate public link' : 'Share with user'}
          </button>
        </form>

        {/* Active shares for this resource */}
        <div style={{ borderTop: '1px solid #e8eaed', paddingTop: '16px' }}>
          <div style={{ fontSize: '13px', fontWeight: 600, color: '#5f6368', marginBottom: '10px' }}>
            ACTIVE SHARES ({existingShares.length})
          </div>

          {loadingShares ? (
            <div style={{ fontSize: '13px', color: '#5f6368', padding: '12px 0' }}>Loading shares...</div>
          ) : existingShares.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#80868b', padding: '10px 0' }}>
              Not shared yet. Create a public link or share with a user ID above.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {existingShares.map((share) => {
                const shareUrl = share.shareToken ? buildShareUrl(share.shareToken) : null;
                return (
                  <div
                    key={share.id}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      gap: '10px', padding: '10px 12px',
                      background: '#f8f9fa', borderRadius: '10px', border: '1px solid #e8eaed',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '13px', fontWeight: 500, color: '#202124' }}>
                          {share.shareToken ? 'Public link' : `User #${share.sharedWithUserId}`}
                        </span>
                        <span style={{
                          fontSize: '11px', fontWeight: 600, padding: '2px 7px', borderRadius: '12px',
                          background: share.permission === 'EDIT' ? '#fef7e0' : '#e8f0fe',
                          color: share.permission === 'EDIT' ? '#b06000' : '#1967d2',
                        }}>
                          {share.permission}
                        </span>
                      </div>
                      {share.shareToken && (
                        <div style={{ fontSize: '11px', color: '#5f6368', marginTop: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          Token: {share.shareToken}
                        </div>
                      )}
                      {share.expiresAt && (
                        <div style={{ fontSize: '11px', color: '#80868b', marginTop: '2px' }}>
                          Expires: {new Date(share.expiresAt).toLocaleString()}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                      {shareUrl && (
                        <button
                          type="button"
                          onClick={() => handleCopy(shareUrl, share.id)}
                          title="Copy share link"
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px',
                            padding: '6px 10px', borderRadius: '8px', fontSize: '12px', fontWeight: 500,
                            background: '#e8f0fe', color: '#1967d2',
                          }}
                        >
                          {copiedId === share.id ? <Check size={14} /> : <Copy size={14} />}
                          {copiedId === share.id ? 'Copied' : 'Copy'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRevoke(share.id)}
                        title="Revoke share"
                        style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          padding: '6px 8px', borderRadius: '8px',
                          background: '#fce8e6', color: '#d93025',
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
