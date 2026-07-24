import { useState, useRef } from 'react';
import { fileAPI } from '../api/file';
import { calculateFileHash } from '../utils/crypto';

const CHUNK_CONCURRENCY = 4;   // parallel chunks per file
const MIN_CHUNK = 5 * 1024 * 1024;   //  5MB — S3 minimum
const MAX_CHUNK = 50 * 1024 * 1024;  // 50MB — S3 maximum
const MAX_RETRIES = 3;
const SESSION_PREFIX = 'drivex_upload_';
const URL_TTL_MS = 55 * 60 * 1000; // treat URLs as expired after 55 min (they last 60)

// ── Chunk size chosen ONCE, up front, from file size ──────────────────────────
// It MUST be fixed for the whole upload: the server pre-signs a fixed number of
// part URLs derived from this size, so changing it mid-upload desyncs the client's
// part boundaries from the server's URLs (parts read past EOF → truncated/corrupt
// object). Kept within S3's 5MB..50MB part-size limits, aimed at <= ~1000 parts.
const pickChunkSize = (fileSize) => {
  const target  = Math.ceil(fileSize / 1000);
  const rounded = Math.ceil(target / MIN_CHUNK) * MIN_CHUNK; // round up to a 5MB multiple
  return Math.max(MIN_CHUNK, Math.min(MAX_CHUNK, rounded));
};

// ── Retry a chunk upload up to MAX_RETRIES times with exponential backoff ─────
const uploadWithRetry = async (fn, retries = MAX_RETRIES) => {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (err.name === 'CanceledError' || err.message === 'Upload cancelled') throw err;
      if (attempt === retries) throw err;
      const delay = 1000 * Math.pow(2, attempt); // 1s, 2s, 4s
      await new Promise((r) => setTimeout(r, delay));
    }
  }
};

// ── LocalStorage session helpers (for resume) ─────────────────────────────────
const saveSession = (contentHash, data) => {
  try { localStorage.setItem(SESSION_PREFIX + contentHash, JSON.stringify({ ...data, savedAt: Date.now() })); }
  catch {}
};
const loadSession = (contentHash) => {
  try { return JSON.parse(localStorage.getItem(SESSION_PREFIX + contentHash)); }
  catch { return null; }
};
const clearSession = (contentHash) => {
  try { localStorage.removeItem(SESSION_PREFIX + contentHash); }
  catch {}
};

// ─────────────────────────────────────────────────────────────────────────────

export function useUploader() {
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress]       = useState(0);
  const [speed, setSpeed]             = useState(0);
  const [statusText, setStatusText]   = useState('');
  const [error, setError]             = useState(null);

  const controlsRef = useRef({});

  const pauseUpload = (id) => {
    const ctrl = controlsRef.current[id];
    if (ctrl) {
      ctrl.paused = true;
      ctrl.pausedAt = Date.now(); // record when pause started
    }
  };

  const resumeUpload = (id) => {
    const ctrl = controlsRef.current[id];
    if (ctrl) {
      // accumulate total paused duration so speed calc excludes it
      if (ctrl.pausedAt) {
        ctrl.pausedDuration = (ctrl.pausedDuration || 0) + (Date.now() - ctrl.pausedAt);
        ctrl.pausedAt = null;
      }
      ctrl.paused = false;
      ctrl.abortControllers = []; // clear stale controllers from before pause
      if (ctrl.resumeFn) ctrl.resumeFn();
    }
  };

  const cancelUpload = (id) => {
    const ctrl = controlsRef.current[id];
    if (ctrl) {
      ctrl.cancelled = true;
      ctrl.paused = false;
      if (ctrl.resumeFn) ctrl.resumeFn();
      ctrl.abortControllers.forEach((ac) => ac.abort());
      // Abort the S3 multipart upload to avoid paying for incomplete parts
      if (ctrl.s3UploadId && ctrl.storageKey) {
        fileAPI.abortUpload({ uploadId: ctrl.s3UploadId, storageKey: ctrl.storageKey })
          .catch(() => {}); // fire-and-forget
      }
    }
  };

  const waitIfPaused = (id) => new Promise((resolve) => {
    const ctrl = controlsRef.current[id];
    if (!ctrl || !ctrl.paused) return resolve();
    ctrl.resumeFn = resolve;
  });

  const uploadFile = async (file, folderId = null, onProgress = null, uploadId = null) => {
    const id = uploadId || `${file.name}-${Date.now()}`;
    controlsRef.current[id] = { paused: false, cancelled: false, abortControllers: [], resumeFn: null, pausedDuration: 0, pausedAt: null, s3UploadId: null, storageKey: null };

    setIsUploading(true);
    setProgress(0);
    setSpeed(0);
    setError(null);

    const reportProgress = (pct, bytesPerSec = null) => {
      setProgress(pct);
      if (bytesPerSec !== null) setSpeed(bytesPerSec);
      if (onProgress) onProgress(pct);
    };

    try {
      // ── Step 1: Hash ──────────────────────────────────────────────────────
      setStatusText('Analyzing file...');
      const contentHash = await calculateFileHash(file);
      reportProgress(5);

      // ── Step 2: Check for existing resume session ─────────────────────────
      let session = loadSession(contentHash);
      let presignedUrls, fileId, s3UploadId, storageKey, alreadyUploadedParts = [];
      let chunkSize = MIN_CHUNK; // overwritten below: from session (resume) or file size (fresh)

      if (session) {
        const urlsExpired = Date.now() - session.savedAt > URL_TTL_MS;
        setStatusText('Resuming previous upload...');

        // Ask S3 which parts are already done
        try {
          alreadyUploadedParts = await fileAPI.listUploadedParts({
            uploadId: session.s3UploadId,
            storageKey: session.storageKey,
          });
        } catch {
          // Session invalid (multipart expired on S3 after 7 days) — start fresh
          clearSession(contentHash);
          session = null;
        }

        if (session) {
          // Refresh presigned URLs if expired
          if (urlsExpired) {
            const refreshed = await fileAPI.refreshUploadUrls({
              uploadId: session.s3UploadId,
              storageKey: session.storageKey,
              totalParts: session.totalParts,
            });
            presignedUrls = refreshed;
          } else {
            presignedUrls = session.presignedUrls;
          }

          fileId     = session.fileId;
          s3UploadId = session.s3UploadId;
          storageKey = session.storageKey;
          chunkSize  = session.chunkSize || MIN_CHUNK;
        }
      }

      // ── Step 3: Init upload (only if no valid session) ────────────────────
      if (!session) {
        setStatusText('Preparing upload...');
        chunkSize = pickChunkSize(file.size); // fixed for the whole upload; sent to server
        const initResult = await fileAPI.initUpload({
          name: file.name,
          sizeBytes: file.size,
          mimeType: file.type || 'application/octet-stream',
          contentHash,
          folderId,
          chunkSize,
        });

        if (initResult.deduplicated) {
          reportProgress(100, 0);
          setStatusText('Already uploaded (instant)');
          setIsUploading(false);
          delete controlsRef.current[id];
          return initResult.file;
        }

        fileId       = initResult.fileId;
        s3UploadId   = initResult.uploadId;
        storageKey   = initResult.storageKey;
        presignedUrls = initResult.presignedUrls;
      }

      // Store so cancelUpload can abort the S3 multipart
      if (controlsRef.current[id]) {
        controlsRef.current[id].s3UploadId = s3UploadId;
        controlsRef.current[id].storageKey  = storageKey;
      }

      const totalParts = presignedUrls.length;
      const completedPartsMap = {};
      alreadyUploadedParts.forEach((p) => { completedPartsMap[p.PartNumber] = p; });

      const bytesPerChunk  = new Array(totalParts).fill(0);
      // Pre-fill bytes for already-uploaded parts
      alreadyUploadedParts.forEach((p) => {
        const chunkStart = (p.PartNumber - 1) * chunkSize;
        const chunkEnd   = Math.min(chunkStart + chunkSize, file.size);
        bytesPerChunk[p.PartNumber - 1] = chunkEnd - chunkStart;
      });

      const uploadStartTime = Date.now();
      let measuredSpeed = 0;

      // Save session immediately so resume works if browser closes
      saveSession(contentHash, { fileId, s3UploadId, storageKey, totalParts, presignedUrls, chunkSize, folderId });

      setStatusText(`Uploading ${totalParts} chunk${totalParts > 1 ? 's' : ''} in parallel...`);

      // ── Step 4: Upload chunks in parallel batches ─────────────────────────
      for (let batchStart = 0; batchStart < totalParts; batchStart += CHUNK_CONCURRENCY) {
        if (controlsRef.current[id]?.cancelled) throw new Error('Upload cancelled');
        await waitIfPaused(id);
        if (controlsRef.current[id]?.cancelled) throw new Error('Upload cancelled');

        const batchEnd     = Math.min(batchStart + CHUNK_CONCURRENCY, totalParts);
        const batchIndices = Array.from({ length: batchEnd - batchStart }, (_, k) => batchStart + k);

        await Promise.all(batchIndices.map(async (i) => {
          const partNumber = i + 1;

          // Skip already-uploaded parts (resume)
          if (completedPartsMap[partNumber]) return;

          const part       = presignedUrls[i];
          const currentChunkSize = chunkSize; // snapshot for this chunk
          const chunkStart = i * currentChunkSize;
          const chunkEnd   = Math.min(chunkStart + currentChunkSize, file.size);
          const chunkBlob  = file.slice(chunkStart, chunkEnd);

          const abortController = new AbortController();
          controlsRef.current[id].abortControllers.push(abortController);

          const etag = await uploadWithRetry(async () => {
            return fileAPI.uploadPartToS3(part.url, chunkBlob, (loaded) => {
              bytesPerChunk[i] = loaded;
              const totalUploaded = bytesPerChunk.reduce((a, b) => a + b, 0);
              // Subtract total time spent paused so speed reflects actual transfer rate
              const pausedMs = controlsRef.current[id]?.pausedDuration || 0;
              const activeMs = Date.now() - uploadStartTime - pausedMs;
              const elapsed  = activeMs / 1000;
              measuredSpeed  = elapsed > 0 ? totalUploaded / elapsed : 0;
              const pct = 10 + Math.round((totalUploaded / file.size) * 80);
              reportProgress(pct, measuredSpeed);
            }, abortController.signal);
          });

          bytesPerChunk[i] = chunkBlob.size;
          completedPartsMap[partNumber] = { PartNumber: partNumber, ETag: etag };
        }));
      }

      // ── Step 5: Complete ──────────────────────────────────────────────────
      setStatusText('Finalizing...');
      const parts = Object.values(completedPartsMap).sort((a, b) => a.PartNumber - b.PartNumber);
      const result = await fileAPI.completeUpload({ fileId, uploadId: s3UploadId, storageKey, parts });

      // Clear resume session on success
      clearSession(contentHash);

      reportProgress(100, 0);
      setStatusText('Upload complete!');
      setIsUploading(false);
      delete controlsRef.current[id];
      return result;

    } catch (err) {
      const message = err.message === 'Upload cancelled'
        ? 'Upload cancelled'
        : err.response?.data?.message || err.response?.data?.error || err.message || 'Upload failed';
      setError(message);
      setStatusText(message);
      setIsUploading(false);
      delete controlsRef.current[id];
      throw err;
    }
  };

  const resetStatus = () => {
    setProgress(0); setSpeed(0); setStatusText(''); setError(null);
  };

  return { uploadFile, isUploading, progress, speed, statusText, error, resetStatus, pauseUpload, resumeUpload, cancelUpload };
}
