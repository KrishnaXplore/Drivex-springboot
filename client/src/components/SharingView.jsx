import { useState } from 'react';
import {
  Users,
  Share2,
  Link2,
  Copy,
  Check,
  Trash2,
  Folder,
  FileText,
  ExternalLink,
  X,
} from 'lucide-react';
import { buildShareUrl } from '../api/sharing';

const extractToken = (input) => {
  const trimmed = (input || '').trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('://') || trimmed.includes('shareToken=')) {
      const url = trimmed.includes('://')
        ? new URL(trimmed)
        : new URL(`https://placeholder.local/${trimmed.startsWith('?') ? trimmed : '?' + trimmed}`);
      const tokenParam = url.searchParams.get('shareToken');
      if (tokenParam) return tokenParam.trim();
    }
  } catch {
    // Fall back to raw token string
  }
  return trimmed;
};

export default function SharingView({
  activeTab, // 'shared-with-me' | 'my-shares'
  shares,
  loading,
  resolvedShare,
  resolvingToken,
  onResolveToken,
  onClearResolved,
  onRevoke,
  onOpenSharedFile,
  addToast,
}) {
  const [tokenInput, setTokenInput] = useState('');
  const [copiedId, setCopiedId] = useState(null);

  const isMyShares = activeTab === 'my-shares';

  const handleCopy = async (token, key) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(token));
      setCopiedId(key);
      addToast('Share link copied to clipboard', 'success');
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      addToast('Copy failed — copy token: ' + token, 'error');
    }
  };

  const handleResolveSubmit = (e) => {
    e.preventDefault();
    const token = extractToken(tokenInput);
    if (!token) {
      addToast('Enter a share token or share link', 'error');
      return;
    }
    onResolveToken(token);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header + Token Resolver */}
      <div style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            width: '38px', height: '38px', borderRadius: '10px',
            background: '#e8f0fe', color: '#1967d2',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {isMyShares ? <Share2 size={18} /> : <Users size={18} />}
          </div>
          <div>
            <h2 style={{ fontSize: '18px', fontWeight: 500, color: '#202124' }}>
              {isMyShares ? 'My shares' : 'Shared with me'}
            </h2>
            <p style={{ fontSize: '12px', color: '#5f6368' }}>
              {isMyShares
                ? 'Manage public links and user permissions you created'
                : 'Files and folders other DriveX users shared with you'}
            </p>
          </div>
        </div>

        <form onSubmit={handleResolveSubmit} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            className="field-input"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Paste share token or link…"
            style={{ width: '260px', padding: '8px 12px', fontSize: '13px' }}
          />
          <button type="submit" className="btn-filled" disabled={resolvingToken} style={{ padding: '8px 14px', fontSize: '13px' }}>
            {resolvingToken ? 'Resolving…' : 'Open link'}
          </button>
        </form>
      </div>

      {/* Resolved Share Link Result */}
      {resolvedShare && (
        <div style={{
          padding: '16px 18px',
          borderRadius: '12px',
          background: '#e8f0fe',
          border: '1px solid #c2d7fa',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <Link2 size={20} color="#1967d2" />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#174ea6' }}>
                Resolved Share Link · {resolvedShare.resourceType === 'folder' ? 'Folder' : 'File'} #{resolvedShare.resourceId}
              </div>
              <div style={{ fontSize: '12px', color: '#3c4043', marginTop: '2px' }}>
                Owner: User #{resolvedShare.ownerId} · Permission: <strong>{resolvedShare.permission}</strong>
                {resolvedShare.expiresAt
                  ? ` · Expires: ${new Date(resolvedShare.expiresAt).toLocaleString()}`
                  : ' · No expiration'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {resolvedShare.resourceType === 'file' && onOpenSharedFile && (
              <button
                type="button"
                className="btn-filled"
                onClick={() => onOpenSharedFile(resolvedShare.resourceId)}
                style={{ padding: '7px 12px', fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <ExternalLink size={14} /> Open file
              </button>
            )}
            <button type="button" className="btn-icon" onClick={onClearResolved} title="Dismiss">
              <X size={18} color="#3c4043" />
            </button>
          </div>
        </div>
      )}

      {/* Shares List */}
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton" style={{ height: '64px', borderRadius: '12px' }} />
          ))}
        </div>
      ) : shares.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '64px 20px', color: '#80868b', background: '#f8f9fa', borderRadius: '16px' }}>
          <Share2 size={44} color="#bdc1c6" style={{ margin: '0 auto 12px' }} />
          <p style={{ fontSize: '15px', color: '#5f6368', marginBottom: '6px' }}>
            {isMyShares ? 'You have not shared any files or folders yet' : 'Nothing has been shared with you yet'}
          </p>
          <p style={{ fontSize: '13px' }}>
            {isMyShares
              ? 'Use the Share option on any file or folder in My Drive to create a link or share with a user.'
              : 'You can also paste a public share token above to inspect a shared link.'}
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {shares.map((share) => {
            const isFolder = share.resourceType === 'folder';
            const isExpired = share.expiresAt && new Date(share.expiresAt).getTime() < Date.now();
            return (
              <div
                key={share.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                  padding: '14px 16px',
                  background: '#fff',
                  border: '1px solid #e8eaed',
                  borderRadius: '12px',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: 1 }}>
                  <div style={{
                    width: '38px', height: '38px', borderRadius: '10px',
                    background: isFolder ? '#fef7e0' : '#e8f0fe',
                    color: isFolder ? '#f29900' : '#1967d2',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    {isFolder ? <Folder size={18} /> : <FileText size={18} />}
                  </div>

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '14px', fontWeight: 500, color: '#202124', textTransform: 'capitalize' }}>
                        {share.resourceType} #{share.resourceId}
                      </span>
                      <span style={{
                        fontSize: '11px', fontWeight: 600, padding: '2px 8px', borderRadius: '12px',
                        background: share.permission === 'EDIT' ? '#fef7e0' : '#e8f0fe',
                        color: share.permission === 'EDIT' ? '#b06000' : '#1967d2',
                      }}>
                        {share.permission}
                      </span>
                      {isExpired && (
                        <span style={{
                          fontSize: '11px', fontWeight: 600, padding: '2px 8px', borderRadius: '12px',
                          background: '#fce8e6', color: '#d93025',
                        }}>
                          EXPIRED
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '12px', color: '#5f6368', marginTop: '3px', wordBreak: 'break-all' }}>
                      {isMyShares
                        ? share.shareToken
                          ? `Public link · Token: ${share.shareToken}`
                          : `Shared with User #${share.sharedWithUserId}`
                        : `Shared by User #${share.ownerId}`}
                      {share.createdAt && ` · ${new Date(share.createdAt).toLocaleDateString()}`}
                      {share.expiresAt && ` · Expires ${new Date(share.expiresAt).toLocaleString()}`}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                  {!isFolder && isMyShares && onOpenSharedFile && (
                    <button
                      type="button"
                      onClick={() => onOpenSharedFile(share.resourceId)}
                      title="Open file"
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '5px',
                        padding: '7px 11px', borderRadius: '8px', fontSize: '12px', fontWeight: 500,
                        background: '#f1f3f4', color: '#3c4043',
                      }}
                    >
                      <ExternalLink size={14} /> Open
                    </button>
                  )}

                  {share.shareToken && (
                    <button
                      type="button"
                      onClick={() => handleCopy(share.shareToken, share.id)}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '5px',
                        padding: '7px 11px', borderRadius: '8px', fontSize: '12px', fontWeight: 500,
                        background: '#e8f0fe', color: '#1967d2',
                      }}
                    >
                      {copiedId === share.id ? <Check size={14} /> : <Copy size={14} />}
                      {copiedId === share.id ? 'Copied' : 'Copy link'}
                    </button>
                  )}

                  {isMyShares && (
                    <button
                      type="button"
                      onClick={() => onRevoke(share.id)}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '5px',
                        padding: '7px 11px', borderRadius: '8px', fontSize: '12px', fontWeight: 500,
                        background: '#fce8e6', color: '#d93025',
                      }}
                    >
                      <Trash2 size={14} /> Revoke
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
