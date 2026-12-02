import { useState, useEffect, useRef, useCallback } from 'react';
import { Share2, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { metadataAPI } from '../api/metadata';
import { fileAPI } from '../api/file';
import { sharingAPI } from '../api/sharing';
import { useUploader } from '../hooks/useUploader';
import ShareModal from '../components/ShareModal';
import SharingView from '../components/SharingView';

// ── Helpers ──────────────────────────────────────────────────────────────────

const formatSize = (bytes) => {
  if (!bytes) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
};

const getFileEmoji = (mime = '', name = '') => {
  const ext = name.split('.').pop()?.toLowerCase();
  if (mime.startsWith('image/')) return '🖼️';
  if (mime.startsWith('video/')) return '🎬';
  if (mime.startsWith('audio/')) return '🎵';
  if (mime === 'application/pdf') return '📄';
  if (mime.includes('presentationml') || mime === 'application/vnd.ms-powerpoint' || ext === 'ppt' || ext === 'pptx') return '📊';
  if (mime.includes('wordprocessingml') || mime === 'application/vnd.ms-word' || ext === 'doc' || ext === 'docx') return '📝';
  if (mime.includes('spreadsheetml') || mime === 'application/vnd.ms-excel' || ext === 'xls' || ext === 'xlsx') return '📈';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mime.includes('zip')) return '🗜️';
  if (ext === 'txt' || mime === 'text/plain') return '📃';
  return '📄';
};

const isPreviewable = (mime = '', name = '') => {
  return (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    mime === 'application/pdf'
  );
};

const getThumbBg = (mime = '', name = '') => {
  const ext = name.split('.').pop()?.toLowerCase();
  if (mime.startsWith('image/')) return '#e8f5e9';
  if (mime.startsWith('video/')) return '#f3e5f5';
  if (mime.startsWith('audio/')) return '#e1f5fe';
  if (mime === 'application/pdf') return '#ffebee';
  if (mime.includes('presentationml') || ext === 'ppt' || ext === 'pptx') return '#fff3e0';
  if (mime.includes('wordprocessingml') || ext === 'doc' || ext === 'docx') return '#e3f2fd';
  if (mime.includes('spreadsheetml') || ext === 'xls' || ext === 'xlsx') return '#e8f5e9';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '#f5f5f5';
  return '#f1f3f4';
};

// ── SVG Icons ─────────────────────────────────────────────────────────────────

const FolderIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" className="folder-icon" style={{ flexShrink: 0 }}>
    <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
  </svg>
);
const FileIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" className="file-icon">
    <path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/>
  </svg>
);
const MenuIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="#5f6368">
    <path d="M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z"/>
  </svg>
);
const CloseIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="#5f6368">
    <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
  </svg>
);
const DownloadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
    <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
  </svg>
);
const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
    <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
  </svg>
);
const SignOutIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
    <path d="M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z"/>
  </svg>
);

// ── Component ─────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const { user, logout } = useAuth();

  const [files, setFiles] = useState([]);
  const [folders, setFolders] = useState([]);
  const [currentFolder, setCurrentFolder] = useState({ id: 'root', name: 'My Drive' });
  const [folderPath, setFolderPath] = useState([{ id: 'root', name: 'My Drive' }]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  // UI state
  const [activeNav, setActiveNav] = useState('drive'); // 'drive' | 'shared-with-me' | 'my-shares'
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newDropdownOpen, setNewDropdownOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [previewFile, setPreviewFile] = useState(null);   // { url, file }
  const [fileMenu, setFileMenu] = useState(null);          // file whose ⋮ menu is open
  const [confirmDelete, setConfirmDelete] = useState(null); // file pending deletion
  const [shareTarget, setShareTarget] = useState(null);    // { resourceType, resourceId, name }
  const [shares, setShares] = useState([]);
  const [sharesLoading, setSharesLoading] = useState(false);
  const [resolvedShare, setResolvedShare] = useState(null);
  const [resolvingToken, setResolvingToken] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);

  const fileInputRef = useRef(null);
  const dropdownRef = useRef(null);
  const fileMenuRef = useRef(null);
  const profileMenuRef = useRef(null);
  const { uploadFile, speed, pauseUpload, resumeUpload, cancelUpload } = useUploader();

  const formatSpeed = (bytesPerSec) => {
    if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / 1024 / 1024).toFixed(1)} MB/s`;
    if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
    return `${Math.round(bytesPerSec)} B/s`;
  };

  // Per-file upload progress: { id -> { name, progress, paused } }
  const [uploadQueue, setUploadQueue] = useState({});
  const uploadQueueRef = useRef({});

  const setFileProgress = (id, name, pct) => {
    const existing = uploadQueueRef.current[id] || {};
    uploadQueueRef.current = { ...uploadQueueRef.current, [id]: { ...existing, name, progress: pct } };
    setUploadQueue({ ...uploadQueueRef.current });
  };
  const removeFileProgress = (id) => {
    const next = { ...uploadQueueRef.current };
    delete next[id];
    uploadQueueRef.current = next;
    setUploadQueue({ ...next });
  };
  const togglePause = (id) => {
    const entry = uploadQueueRef.current[id];
    if (!entry) return;
    if (entry.paused) {
      resumeUpload(id);
      uploadQueueRef.current = { ...uploadQueueRef.current, [id]: { ...entry, paused: false } };
    } else {
      pauseUpload(id);
      uploadQueueRef.current = { ...uploadQueueRef.current, [id]: { ...entry, paused: true } };
    }
    setUploadQueue({ ...uploadQueueRef.current });
  };
  const handleCancel = (id) => {
    cancelUpload(id);
    removeFileProgress(id);
  };

  const uploadEntries = Object.values(uploadQueue);
  const isUploading = uploadEntries.length > 0;
  const overallProgress = isUploading
    ? Math.round(uploadEntries.reduce((sum, f) => sum + f.progress, 0) / uploadEntries.length)
    : 0;

  // ── Toast helpers ─────────────────────────────────────────────────────────

  const addToast = useCallback((msg, type = 'info') => {
    const id = Date.now();
    setToasts(prev => [...prev, { id, msg, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3500);
  }, []);

  // ── Outside-click handlers ────────────────────────────────────────────────

  useEffect(() => {
    const handler = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setNewDropdownOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    const handler = (e) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target)) setFileMenu(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    const handler = (e) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
        setProfileDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // ── Data fetching ─────────────────────────────────────────────────────────

  useEffect(() => { fetchContent(); }, [currentFolder.id, searchQuery]);

  const fetchContent = async () => {
    setLoading(true);
    try {
      if (searchQuery.trim()) {
        const result = await metadataAPI.searchFiles(searchQuery);
        setFiles(result.data || []);
        setFolders([]);
      } else {
        const [filesResult, foldersResult] = await Promise.all([
          metadataAPI.getFolderContents(currentFolder.id),
          metadataAPI.listSubfolders(currentFolder.id),
        ]);
        setFiles(filesResult.data || []);
        setFolders(foldersResult.data || []);
      }
    } catch (err) {
      addToast('Failed to load files', 'error');
    } finally {
      setLoading(false);
    }
  };

  const fetchShares = useCallback(async (tab) => {
    if (tab !== 'shared-with-me' && tab !== 'my-shares') return;
    setSharesLoading(true);
    try {
      const result = tab === 'my-shares'
        ? await sharingAPI.listSharedByMe()
        : await sharingAPI.listSharedWithMe();
      setShares(result?.data || []);
    } catch (err) {
      addToast('Failed to load shares: ' + (err.response?.data?.message || err.message), 'error');
    } finally {
      setSharesLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    if (activeNav === 'shared-with-me' || activeNav === 'my-shares') {
      fetchShares(activeNav);
    }
  }, [activeNav, fetchShares]);

  const handleResolveToken = useCallback(async (token) => {
    setResolvingToken(true);
    try {
      const share = await sharingAPI.resolveShareLink(token);
      setResolvedShare(share);
      addToast('Share link resolved', 'success');
    } catch (err) {
      addToast(err.response?.data?.message || 'Share link invalid or expired', 'error');
    } finally {
      setResolvingToken(false);
    }
  }, [addToast]);

  useEffect(() => {
    const tokenParam = new URLSearchParams(window.location.search).get('shareToken');
    if (tokenParam) {
      setActiveNav('shared-with-me');
      handleResolveToken(tokenParam);
    }
  }, [handleResolveToken]);

  const handleRevokeShare = async (shareId) => {
    try {
      await sharingAPI.revokeShare(shareId);
      addToast('Share revoked', 'success');
      fetchShares(activeNav);
    } catch (err) {
      addToast('Failed to revoke share: ' + (err.response?.data?.message || err.message), 'error');
    }
  };

  const handleOpenSharedFile = async (fileId) => {
    const owned = files.find((f) => Number(f.id) === Number(fileId));
    if (owned) {
      handleFileClick(owned);
      return;
    }
    try {
      const url = await fileAPI.getDownloadUrl(fileId);
      setPreviewFile({ url, file: { id: fileId, name: `Shared file #${fileId}`, mime_type: '', size_bytes: 0 } });
    } catch (err) {
      addToast('Cannot open file: ' + (err.response?.data?.message || err.message), 'error');
    }
  };

  // ── File actions ──────────────────────────────────────────────────────────

  const handleFileClick = async (file) => {
    try {
      const url = await fileAPI.getDownloadUrl(file.id);
      setPreviewFile({ url, file });
    } catch (err) {
      addToast('Failed to open file: ' + err.message, 'error');
    }
  };

  const handleDownload = async (file) => {
    setFileMenu(null);
    try {
      const url = await fileAPI.getDownloadUrl(file.id);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', file.name);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      const ext = file.name.split('.').pop()?.toUpperCase();
      const hint =
        ['PPT', 'PPTX'].includes(ext) ? ' — open with PowerPoint or Google Slides' :
        ['DOC', 'DOCX'].includes(ext) ? ' — open with Word or Google Docs' :
        ['XLS', 'XLSX'].includes(ext) ? ' — open with Excel or Google Sheets' :
        ['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(ext) ? ' — extract to view contents' : '';
      addToast(`Downloading "${file.name}"${hint}`, 'info');
    } catch (err) {
      addToast('Download failed: ' + err.message, 'error');
    }
  };

  const handleDeleteConfirmed = async () => {
    const file = confirmDelete;
    setConfirmDelete(null);
    setPreviewFile(null);
    try {
      await metadataAPI.deleteFile(file.id);
      addToast(`"${file.name}" deleted`, 'success');
      fetchContent();
    } catch (err) {
      addToast('Delete failed: ' + err.message, 'error');
    }
  };

  // ── Upload / Folder ───────────────────────────────────────────────────────

  const handleFileUpload = async (e) => {
    const selectedFiles = Array.from(e.target.files);
    if (!selectedFiles.length) return;
    setNewDropdownOpen(false);
    const folderId = currentFolder.id === 'root' ? null : currentFolder.id;

    // Upload all files concurrently, each with its own progress tracker
    const results = await Promise.allSettled(
      selectedFiles.map((file) => {
        const id = `${file.name}-${Date.now()}-${Math.random()}`;
        uploadQueueRef.current = { ...uploadQueueRef.current, [id]: { name: file.name, progress: 0, paused: false } };
        setUploadQueue({ ...uploadQueueRef.current });
        return uploadFile(file, folderId, (pct) => setFileProgress(id, file.name, pct), id)
          .finally(() => removeFileProgress(id));
      })
    );

    const succeeded = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.filter(r => r.status === 'rejected').length;

    if (succeeded > 0) addToast(`${succeeded} file${succeeded > 1 ? 's' : ''} uploaded`, 'success');
    if (failed > 0) addToast(`${failed} file${failed > 1 ? 's' : ''} failed`, 'error');

    fetchContent();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleCreateFolder = async (e) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await metadataAPI.createFolder(newFolderName, currentFolder.id === 'root' ? null : currentFolder.id);
      addToast(`Folder "${newFolderName}" created`, 'success');
      setNewFolderName('');
      setFolderModalOpen(false);
      fetchContent();
    } catch (err) {
      addToast('Failed to create folder: ' + err.message, 'error');
    }
  };

  const navigateToFolder = (folder) => {
    setCurrentFolder(folder);
    setFolderPath([...folderPath, folder]);
    setSearchQuery('');
  };

  const navigateToPath = (index) => {
    const newPath = folderPath.slice(0, index + 1);
    setCurrentFolder(newPath[newPath.length - 1]);
    setFolderPath(newPath);
    setSearchQuery('');
  };

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="layout">
      {sidebarOpen && (
        <div className="modal-overlay" onClick={() => setSidebarOpen(false)} style={{ zIndex: 40 }} />
      )}

      {/* ── Sidebar ── */}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div style={{ padding: '16px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <svg width="32" height="32" viewBox="0 0 36 36">
              <path fill="#FFC107" d="M25 32L14 13h15.2l7.6 13.2z"/>
              <path fill="#4CAF50" d="M11 32L0 13l7.6-13.2L18.6 13z"/>
              <path fill="#2196F3" d="M32.6 13L25 26.2 11 2h15.2z"/>
            </svg>
            <h1 style={{ fontSize: '22px', fontWeight: '400', color: '#5f6368' }}>DriveX</h1>
          </div>
          <button className="menu-toggle" onClick={() => setSidebarOpen(false)}>
            <CloseIcon />
          </button>
        </div>

        <div style={{ padding: '8px 16px', position: 'relative' }} ref={dropdownRef}>
          <button
            className="btn-tonal elevation-1"
            style={{ width: '150px', gap: '12px' }}
            onClick={() => setNewDropdownOpen(!newDropdownOpen)}
          >
            <span style={{ fontSize: '22px', lineHeight: 1 }}>+</span>
            New
          </button>

          {newDropdownOpen && (
            <div className="dropdown-menu">
              <button
                className="dropdown-item"
                onClick={() => { setFolderModalOpen(true); setNewDropdownOpen(false); }}
              >
                <FolderIcon /> New folder
              </button>
              <div style={{ height: '1px', backgroundColor: 'var(--color-outline-variant)', margin: '4px 0' }} />
              <button className="dropdown-item" onClick={() => fileInputRef.current.click()}>
                <FileIcon /> File upload
              </button>
            </div>
          )}
          <input type="file" multiple ref={fileInputRef} onChange={handleFileUpload} style={{ display: 'none' }} />
        </div>

        <nav style={{ padding: '12px 16px', flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <button
            type="button"
            className={`nav-item ${activeNav === 'drive' ? 'active' : ''}`}
            onClick={() => { setActiveNav('drive'); setSidebarOpen(false); }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V5h14v14z"/>
              <path d="M7 12h2v5H7zm4-3h2v8h-2zm4-4h2v12h-2z"/>
            </svg>
            <span>My Drive</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeNav === 'shared-with-me' ? 'active' : ''}`}
            onClick={() => { setActiveNav('shared-with-me'); setSidebarOpen(false); }}
          >
            <Users size={18} />
            <span>Shared with me</span>
          </button>

          <button
            type="button"
            className={`nav-item ${activeNav === 'my-shares' ? 'active' : ''}`}
            onClick={() => { setActiveNav('my-shares'); setSidebarOpen(false); }}
          >
            <Share2 size={18} />
            <span>My shares</span>
          </button>
        </nav>

        {/* Upload progress */}
        {isUploading && (
          <div style={{
            margin: '12px 16px 20px',
            padding: '14px 16px',
            background: '#fff',
            borderRadius: '12px',
            border: '1px solid var(--color-outline-variant)',
            boxShadow: '0 1px 4px rgba(0,0,0,0.08)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
              <span style={{ fontSize: '13px', color: '#3c4043', fontWeight: 500 }}>
                Uploading {uploadEntries.length} file{uploadEntries.length > 1 ? 's' : ''}…
              </span>
              <span style={{ fontSize: '13px', color: '#1a73e8', fontWeight: 500 }}>
                {speed > 0 ? formatSpeed(speed) + ' · ' : ''}{overallProgress}%
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${overallProgress}%` }} />
            </div>
            <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {Object.entries(uploadQueue).map(([id, f]) => (
                <div key={id}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                    <span style={{ fontSize: '11px', color: '#5f6368', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{f.name}</span>
                    <span style={{ fontSize: '11px', color: '#1a73e8', flexShrink: 0 }}>{f.progress}%</span>
                    {/* Pause / Resume */}
                    <button
                      onClick={() => togglePause(id)}
                      title={f.paused ? 'Resume' : 'Pause'}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px', color: '#5f6368', flexShrink: 0 }}
                    >
                      {f.paused
                        ? <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                        : <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
                      }
                    </button>
                    {/* Cancel */}
                    <button
                      onClick={() => handleCancel(id)}
                      title="Cancel"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px', color: '#d93025', flexShrink: 0 }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
                    </button>
                  </div>
                  <div className="progress-track" style={{ height: '3px' }}>
                    <div className="progress-fill" style={{ width: `${f.progress}%`, background: f.paused ? '#fbbc04' : undefined }} />
                  </div>
                  {f.paused && <span style={{ fontSize: '10px', color: '#fbbc04' }}>Paused</span>}
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* ── Main Content ── */}
      <main className="main-content">
        <header className="header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1 }}>
            <button className="menu-toggle" onClick={() => setSidebarOpen(true)}><MenuIcon /></button>
            <div className="search-bar">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="#5f6368" style={{ margin: '0 12px', flexShrink: 0 }}>
                <path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
              </svg>
              <input
                type="text"
                className="search-input"
                placeholder="Search in DriveX"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (e.target.value) setActiveNav('drive');
                }}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  style={{ marginRight: '8px', background: 'none', border: 'none', cursor: 'pointer', color: '#5f6368', fontSize: '18px', padding: '2px 6px' }}
                >
                  ×
                </button>
              )}
            </div>
          </div>

          <div ref={profileMenuRef} style={{ position: 'relative', flexShrink: 0, marginLeft: '8px' }}>
            <button
              onClick={() => setProfileDropdownOpen((prev) => !prev)}
              aria-label="Account details"
              title={`Logged in as ${user?.email}`}
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '50%',
                background: '#1a73e8',
                color: '#fff',
                border: 'none',
                cursor: 'pointer',
                fontSize: '15px',
                fontWeight: '600',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: profileDropdownOpen ? '0 0 0 3px rgba(26,115,232,0.3)' : 'none',
                transition: 'box-shadow 0.2s ease',
              }}
            >
              {user?.email?.charAt(0).toUpperCase() || 'U'}
            </button>

            {profileDropdownOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  right: 0,
                  width: '280px',
                  backgroundColor: '#ffffff',
                  borderRadius: '16px',
                  boxShadow: '0 4px 20px rgba(0, 0, 0, 0.15), 0 0 1px rgba(0, 0, 0, 0.1)',
                  border: '1px solid #e0e0e0',
                  padding: '20px 16px 16px',
                  zIndex: 100,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  boxSizing: 'border-box',
                }}
              >
                {/* Large Avatar */}
                <div
                  style={{
                    width: '60px',
                    height: '60px',
                    borderRadius: '50%',
                    background: '#1a73e8',
                    color: '#ffffff',
                    fontSize: '26px',
                    fontWeight: '600',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '12px',
                    boxShadow: '0 2px 8px rgba(26,115,232,0.25)',
                  }}
                >
                  {user?.email?.charAt(0).toUpperCase() || 'U'}
                </div>

                {/* Email Address */}
                <div
                  style={{
                    fontSize: '14px',
                    fontWeight: '600',
                    color: '#202124',
                    textAlign: 'center',
                    wordBreak: 'break-all',
                    maxWidth: '100%',
                    lineHeight: '1.4',
                  }}
                >
                  {user?.email}
                </div>

                {/* Account Tag */}
                <div
                  style={{
                    fontSize: '11px',
                    fontWeight: '500',
                    color: '#5f6368',
                    background: '#f1f3f4',
                    padding: '3px 10px',
                    borderRadius: '12px',
                    marginTop: '6px',
                    letterSpacing: '0.2px',
                  }}
                >
                  DriveX Account{user?.id ? ` · User #${user.id}` : ''}
                </div>

                {/* Divider Line */}
                <div
                  style={{
                    width: '100%',
                    height: '1px',
                    background: '#e8eaed',
                    margin: '16px 0 12px',
                  }}
                />

                {/* Sign Out Button */}
                <button
                  onClick={() => {
                    setProfileDropdownOpen(false);
                    logout();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    width: '100%',
                    padding: '9px 16px',
                    background: '#ffffff',
                    border: '1px solid #dadce0',
                    borderRadius: '24px',
                    color: '#3c4043',
                    fontSize: '14px',
                    fontWeight: '500',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = '#f8f9fa';
                    e.currentTarget.style.borderColor = '#c2d7fa';
                    e.currentTarget.style.color = '#d93025';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = '#ffffff';
                    e.currentTarget.style.borderColor = '#dadce0';
                    e.currentTarget.style.color = '#3c4043';
                  }}
                >
                  <SignOutIcon />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="content-area">
          {activeNav !== 'drive' ? (
            <SharingView
              activeTab={activeNav}
              shares={shares}
              loading={sharesLoading}
              resolvedShare={resolvedShare}
              resolvingToken={resolvingToken}
              onResolveToken={handleResolveToken}
              onClearResolved={() => setResolvedShare(null)}
              onRevoke={handleRevokeShare}
              onOpenSharedFile={handleOpenSharedFile}
              addToast={addToast}
            />
          ) : (
            <>
              {/* Breadcrumb */}
          {!searchQuery && (
            <div className="breadcrumb">
              {folderPath.map((folder, index) => (
                <div key={folder.id} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  {index < folderPath.length - 1 ? (
                    <span className="breadcrumb-item" onClick={() => navigateToPath(index)}>{folder.name}</span>
                  ) : (
                    <span style={{ color: 'var(--color-on-surface)', fontWeight: 500 }}>{folder.name}</span>
                  )}
                  {index < folderPath.length - 1 && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="#5f6368"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>
                  )}
                </div>
              ))}
            </div>
          )}

          {searchQuery && (
            <div style={{ marginBottom: '20px', fontSize: '16px', color: 'var(--color-on-surface)' }}>
              Results for <strong>"{searchQuery}"</strong>
            </div>
          )}

          {/* Loading skeletons */}
          {loading ? (
            <div className="file-grid" style={{ marginTop: '8px' }}>
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} style={{ borderRadius: '12px', overflow: 'hidden' }}>
                  <div className="skeleton" style={{ height: '96px' }} />
                  <div style={{ padding: '10px 10px 12px', background: 'var(--color-surface-container)' }}>
                    <div className="skeleton" style={{ height: '12px', width: '80%', marginBottom: '6px' }} />
                    <div className="skeleton" style={{ height: '10px', width: '40%' }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* Folders */}
              {folders.length > 0 && (
                <div style={{ marginBottom: '28px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#5f6368', marginBottom: '12px', letterSpacing: '0.2px' }}>
                    FOLDERS
                  </div>
                  <div className="grid">
                    {folders.map(folder => (
                      <div
                        key={folder.id}
                        className="card"
                        onClick={() => navigateToFolder(folder)}
                        title={folder.name}
                      >
                        <FolderIcon />
                        <span style={{
                          fontSize: '13px', color: '#3c4043', fontWeight: 500,
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1,
                        }}>
                          {folder.name}
                        </span>
                        <button
                          type="button"
                          className="btn-icon"
                          title="Share folder"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShareTarget({ resourceType: 'folder', resourceId: folder.id, name: folder.name });
                          }}
                          style={{ width: '28px', height: '28px', flexShrink: 0 }}
                        >
                          <Share2 size={15} color="#5f6368" />
                        </button>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="#bdbdbd" style={{ flexShrink: 0 }}>
                          <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/>
                        </svg>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Files */}
              {files.length > 0 && (
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: '#5f6368', marginBottom: '12px', letterSpacing: '0.2px' }}>
                    FILES
                  </div>
                  <div className="file-grid">
                    {files.map(file => (
                      <div
                        key={file.id}
                        className="file-card-v"
                        onClick={() => handleFileClick(file)}
                        title={file.name}
                      >
                        {/* Thumbnail area */}
                        <div
                          className="file-card-thumb"
                          style={{ backgroundColor: getThumbBg(file.mime_type, file.name) }}
                        >
                          <span>{getFileEmoji(file.mime_type, file.name)}</span>
                        </div>

                        {/* Info row */}
                        <div className="file-card-info">
                          <div className="file-card-name-wrap">
                            <span className="file-card-name">{file.name}</span>
                            <span className="file-card-size">{formatSize(file.size_bytes)}</span>
                          </div>

                          {/* 3-dot menu */}
                          <div style={{ position: 'relative', flexShrink: 0 }}>
                            <button
                              className={`file-menu-btn${fileMenu?.id === file.id ? ' menu-open' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setFileMenu(fileMenu?.id === file.id ? null : file);
                              }}
                              title="More options"
                            >
                              ⋮
                            </button>

                            {fileMenu?.id === file.id && (
                              <div
                                ref={fileMenuRef}
                                className="context-menu"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  className="context-menu-item"
                                  onClick={() => {
                                    setFileMenu(null);
                                    setShareTarget({ resourceType: 'file', resourceId: file.id, name: file.name });
                                  }}
                                >
                                  <Share2 size={15} /> Share
                                </button>
                                <button
                                  className="context-menu-item"
                                  onClick={() => handleDownload(file)}
                                >
                                  <DownloadIcon /> Download
                                </button>
                                <button
                                  className="context-menu-item danger"
                                  onClick={() => { setFileMenu(null); setConfirmDelete(file); }}
                                >
                                  <TrashIcon /> Delete
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Empty state */}
              {folders.length === 0 && files.length === 0 && (
                <div style={{ textAlign: 'center', padding: '80px 20px', color: '#9aa0a6' }}>
                  <svg width="80" height="80" viewBox="0 0 24 24" fill="#dadce0" style={{ marginBottom: '16px' }}>
                    <path d="M20 6h-8l-2-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V6h5.17l2 2H20v10z"/>
                  </svg>
                  <p style={{ fontSize: '16px', color: '#5f6368', marginBottom: '8px' }}>
                    {searchQuery ? 'No files match your search' : 'This folder is empty'}
                  </p>
                  {!searchQuery && (
                    <p style={{ fontSize: '13px' }}>
                      Use the <strong>+ New</strong> button to upload a file or create a folder
                    </p>
                  )}
                </div>
              )}
            </>
          )}
            </>
          )}
        </div>
      </main>

      {/* ── File Preview Modal ── */}
      {previewFile && (
        <div
          className="modal-overlay"
          onClick={() => setPreviewFile(null)}
          style={{ zIndex: 100 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#fff',
              borderRadius: '16px',
              width: '92vw', maxWidth: '1000px', maxHeight: '92vh',
              display: 'flex', flexDirection: 'column', overflow: 'hidden',
              boxShadow: '0 8px 32px rgba(0,0,0,0.24)',
            }}
          >
            {/* Modal header */}
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '12px 16px',
              borderBottom: '1px solid var(--color-outline-variant)',
              gap: '12px',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', overflow: 'hidden', flex: 1 }}>
                <span style={{ fontSize: '20px', flexShrink: 0 }}>
                  {getFileEmoji(previewFile.file.mime_type, previewFile.file.name)}
                </span>
                <span style={{ fontSize: '14px', fontWeight: 500, color: '#3c4043', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {previewFile.file.name}
                </span>
                <span style={{ fontSize: '12px', color: '#9aa0a6', flexShrink: 0 }}>
                  {formatSize(previewFile.file.size_bytes)}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={() => setShareTarget({ resourceType: 'file', resourceId: previewFile.file.id, name: previewFile.file.name })}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '6px',
                    padding: '7px 12px', background: '#e8f0fe', color: '#1967d2',
                    border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                    cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit',
                  }}
                >
                  <Share2 size={15} /> Share
                </button>
                <a
                  href={previewFile.url}
                  download={previewFile.file.name}
                  onClick={() => addToast(`Downloading "${previewFile.file.name}"`, 'info')}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '6px',
                    padding: '7px 14px', background: '#1a73e8', color: '#fff',
                    borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                    textDecoration: 'none', whiteSpace: 'nowrap',
                  }}
                >
                  <DownloadIcon /> Download
                </a>
                <button
                  onClick={() => { setPreviewFile(null); setConfirmDelete(previewFile.file); }}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: '6px',
                    padding: '7px 12px', background: '#fce8e6', color: '#d93025',
                    border: 'none', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                    cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit',
                  }}
                >
                  <TrashIcon /> Delete
                </button>
                <button
                  onClick={() => setPreviewFile(null)}
                  className="btn-icon"
                  title="Close"
                >
                  <CloseIcon />
                </button>
              </div>
            </div>

            {/* Modal body */}
            <div style={{
              flex: 1, overflow: 'auto', display: 'flex',
              alignItems: 'center', justifyContent: 'center',
              background: '#f8f9fa', minHeight: '360px',
            }}>
              {(() => {
                const mime = previewFile.file.mime_type || '';
                const url = previewFile.url;
                const name = previewFile.file.name;
                const ext = name.split('.').pop()?.toUpperCase() || '';

                if (mime.startsWith('image/')) {
                  return (
                    <img
                      src={url}
                      alt={name}
                      style={{ maxWidth: '100%', maxHeight: '78vh', objectFit: 'contain', borderRadius: '4px', padding: '12px' }}
                    />
                  );
                }

                if (mime.startsWith('video/')) {
                  return (
                    <video
                      src={url}
                      controls
                      autoPlay={false}
                      style={{ maxWidth: '100%', maxHeight: '78vh', borderRadius: '4px' }}
                    />
                  );
                }

                if (mime.startsWith('audio/')) {
                  return (
                    <div style={{ padding: '48px', textAlign: 'center' }}>
                      <div style={{ fontSize: '56px', marginBottom: '20px' }}>🎵</div>
                      <p style={{ color: '#5f6368', marginBottom: '24px', fontSize: '15px' }}>{name}</p>
                      <audio src={url} controls style={{ width: '100%', maxWidth: '420px' }} />
                    </div>
                  );
                }

                if (mime === 'application/pdf') {
                  return (
                    <iframe
                      src={url}
                      title={name}
                      style={{ width: '100%', height: '78vh', border: 'none' }}
                    />
                  );
                }

                // Office files, archives, and unknown types
                const emoji = getFileEmoji(mime, name);
                const isOffice = mime.includes('wordprocessingml') || mime.includes('spreadsheetml') || mime.includes('presentationml') || mime === 'application/vnd.ms-powerpoint' || mime === 'application/vnd.ms-excel' || mime === 'application/vnd.ms-word';
                const isArchive = mime.includes('zip') || ['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(ext);

                return (
                  <div style={{ padding: '56px 40px', textAlign: 'center', color: '#5f6368', maxWidth: '400px' }}>
                    <div style={{ fontSize: '72px', marginBottom: '20px' }}>{emoji}</div>
                    <p style={{ fontWeight: 600, color: '#3c4043', fontSize: '16px', marginBottom: '6px' }}>{name}</p>
                    <p style={{ fontSize: '13px', color: '#9aa0a6', marginBottom: '6px' }}>{formatSize(previewFile.file.size_bytes)}</p>
                    <p style={{ fontSize: '13px', marginBottom: '32px', lineHeight: '1.6' }}>
                      {isOffice
                        ? `Browser can't preview ${ext} files.\nDownload and open with the matching app.`
                        : isArchive
                          ? 'Archive files cannot be previewed in the browser.\nDownload to extract the contents.'
                          : 'Preview is not available for this file type.'}
                    </p>
                    <a
                      href={url}
                      download={name}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '8px',
                        padding: '11px 28px', background: '#1a73e8', color: '#fff',
                        borderRadius: '8px', fontSize: '14px', fontWeight: 500, textDecoration: 'none',
                      }}
                    >
                      <DownloadIcon /> Download {ext}
                    </a>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Confirm Modal ── */}
      {confirmDelete && (
        <div className="modal-overlay" onClick={() => setConfirmDelete(null)} style={{ zIndex: 110 }}>
          <div className="confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-modal-icon">🗑️</div>
            <div className="confirm-modal-title">Delete file?</div>
            <div className="confirm-modal-body">
              <strong>"{confirmDelete.name}"</strong> will be permanently deleted and cannot be recovered.
            </div>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
              <button className="btn-cancel" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="btn-delete" onClick={handleDeleteConfirmed}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* ── New Folder Modal ── */}
      {folderModalOpen && (
        <div className="modal-overlay" onClick={() => setFolderModalOpen(false)} style={{ zIndex: 110 }}>
          <div style={{
            background: '#fff', borderRadius: '16px', padding: '28px 24px',
            width: '90%', maxWidth: '400px', boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
          }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: '20px', fontWeight: 500, color: '#3c4043', marginBottom: '20px' }}>New folder</h2>
            <form onSubmit={handleCreateFolder}>
              <input
                autoFocus
                type="text"
                className="field-input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name"
              />
              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={() => setFolderModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-text" disabled={!newFolderName.trim()} style={{ opacity: newFolderName.trim() ? 1 : 0.4 }}>
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Share Modal ── */}
      {shareTarget && (
        <ShareModal
          resource={shareTarget}
          onClose={() => setShareTarget(null)}
          addToast={addToast}
          onSharesChanged={() => {
            if (activeNav !== 'drive') fetchShares(activeNav);
          }}
        />
      )}

      {/* ── Toast Container ── */}
      <div className="toast-container">
        {toasts.map(t => (
          <div key={t.id} className={`toast-item toast-${t.type}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
}
