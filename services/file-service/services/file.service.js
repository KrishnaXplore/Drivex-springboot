const { CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, GetObjectCommand, ListPartsCommand, AbortMultipartUploadCommand, DeleteObjectsCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const s3Client = require('../config/s3');
const axios = require('axios');
const crypto = require('crypto');
const rabbitmq = require('../config/rabbitmq');

const METADATA_URL = process.env.METADATA_SERVICE_URL;
const BUCKET = process.env.S3_BUCKET_NAME;
const INTERNAL_KEY = process.env.INTERNAL_API_KEY;

// Build an S3 client that generates presigned URLs usable by the browser.
// - Local dev (MinIO): endpoint = http://localhost:9005, forcePathStyle = true
// - AWS S3: no endpoint override, forcePathStyle = false
const { S3Client } = require('@aws-sdk/client-s3');
const buildPublicS3Client = () => {
  const config = {
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'admin',
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'super_secret_password',
    },
  };
  if (process.env.S3_ENDPOINT) {
    // MinIO / local: use public-facing endpoint so presigned URLs work in the browser
    const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT;
    config.endpoint = publicEndpoint;
    config.forcePathStyle = true;
  }
  return new S3Client(config);
};

class FileService {
  async initUpload(userId, name, sizeBytes, mimeType, contentHash, folderId, chunkSize) {
    // 1. Check for deduplication by calling Metadata Service
    try {
      const response = await axios.get(`${METADATA_URL}/metadata/files/hash/${contentHash}`, {
        headers: { 'X-Api-Key': INTERNAL_KEY, 'X-User-Id': userId }
      });

      
      const existingFile = response.data;
      if (existingFile && existingFile.storage_key) {
        // deduplicate!
        const newFileRes = await axios.post(`${METADATA_URL}/metadata/files`, {
          name, sizeBytes, mimeType, contentHash, storageKey: existingFile.storage_key, folderId
        }, {
          headers: { 'X-User-Id': userId, 'X-Api-Key': INTERNAL_KEY }
        });
        
        // immediately commit it since bytes are already in S3
        const commitRes = await axios.patch(`${METADATA_URL}/metadata/files/${newFileRes.data.id}/commit`, {}, {
          headers: { 'X-User-Id': userId, 'X-Api-Key': INTERNAL_KEY }
        });
        
        await this._publishFileEvent(commitRes.data, existingFile.storage_key, userId);
        
        return { deduplicated: true, file: commitRes.data };
      }
    } catch (error) {
      if (error.response && error.response.status !== 404) {
        throw error; // throw if it's not a simple 404 Not Found
      }
    }

    // 2. Not deduplicated, generate new upload session
    const storageKey = `user_${userId}/${crypto.randomUUID()}_${name}`;

    // Create multipart upload in S3
    const createUploadCmd = new CreateMultipartUploadCommand({
      Bucket: BUCKET,
      Key: storageKey,
      ContentType: mimeType
    });
    const s3UploadData = await s3Client.send(createUploadCmd);
    const uploadId = s3UploadData.UploadId;

    // Generate pre-signed URLs for chunks. The chunk size is chosen by the client
    // up front and echoed here so the number of pre-signed part URLs matches the
    // number of parts the client will actually upload. Clamp to S3's 5MB..50MB
    // part-size limits using the SAME bounds the client uses (see pickChunkSize).
    const MIN_CHUNK = 5 * 1024 * 1024;
    const MAX_CHUNK = 50 * 1024 * 1024;
    const CHUNK_SIZE = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, chunkSize || MIN_CHUNK));
    const numChunks = Math.ceil(sizeBytes / CHUNK_SIZE) || 1; // at least 1 chunk
    const presignedUrls = [];

    const publicS3Client = buildPublicS3Client();

    for (let i = 1; i <= numChunks; i++) {
      const uploadPartCmd = new UploadPartCommand({
        Bucket: BUCKET,
        Key: storageKey,
        PartNumber: i,
        UploadId: uploadId
      });
      const url = await getSignedUrl(publicS3Client, uploadPartCmd, { expiresIn: 3600 });
      presignedUrls.push({ partNumber: i, url });
    }

    // Register staging file in metadata service
    const fileRes = await axios.post(`${METADATA_URL}/metadata/files`, {
      name, sizeBytes, mimeType, contentHash, storageKey, folderId
    }, {
      headers: { 'X-User-Id': userId, 'X-Api-Key': INTERNAL_KEY }
    });

    return {
      deduplicated: false,
      fileId: fileRes.data.id,
      uploadId,
      storageKey,
      presignedUrls
    };
  }

  async completeUpload(userId, fileId, uploadId, storageKey, parts) {
    // 1. Tell S3 to merge the chunks
    // S3 requires parts to be sorted by PartNumber
    parts.sort((a, b) => a.PartNumber - b.PartNumber);

    const completeCmd = new CompleteMultipartUploadCommand({
      Bucket: BUCKET,
      Key: storageKey,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: parts.map(p => ({
          ETag: p.ETag,
          PartNumber: p.PartNumber
        }))
      }
    });

    await s3Client.send(completeCmd);

    // 2. Tell Metadata Service to commit the file
    const commitRes = await axios.patch(`${METADATA_URL}/metadata/files/${fileId}/commit`, {}, {
      headers: { 'X-User-Id': userId, 'X-Api-Key': INTERNAL_KEY }
    });
    
    await this._publishFileEvent(commitRes.data, storageKey, userId);

    return commitRes.data;
  }

  async _publishFileEvent(fileData, storageKey, userId) {
    try {
      const payload = {
        fileId: fileData.id,
        ownerId: userId,
        sizeBytes: fileData.size_bytes,
        mimeType: fileData.mime_type,
        objectKey: storageKey
      };
      
      await rabbitmq.publishEvent('file.uploaded', payload);
    } catch (error) {
      console.error('Failed to publish event to RabbitMQ', error);
    }
  }

  // Aborts an in-progress multipart upload, freeing S3 storage for incomplete parts
  async abortUpload(uploadId, storageKey) {
    const cmd = new AbortMultipartUploadCommand({ Bucket: BUCKET, Key: storageKey, UploadId: uploadId });
    await s3Client.send(cmd);
  }

  // Returns new presigned URLs for an existing multipart upload session (used for resume)
  async refreshUploadUrls(uploadId, storageKey, totalParts) {
    const publicS3Client = buildPublicS3Client();
    const presignedUrls = [];
    for (let i = 1; i <= totalParts; i++) {
      const cmd = new UploadPartCommand({ Bucket: BUCKET, Key: storageKey, PartNumber: i, UploadId: uploadId });
      const url = await getSignedUrl(publicS3Client, cmd, { expiresIn: 3600 });
      presignedUrls.push({ partNumber: i, url });
    }
    return presignedUrls;
  }

  // Lists parts already uploaded to S3 for a multipart session (used for resume)
  async listUploadedParts(uploadId, storageKey) {
    const cmd = new ListPartsCommand({ Bucket: BUCKET, Key: storageKey, UploadId: uploadId });
    const response = await s3Client.send(cmd);
    return (response.Parts || []).map(p => ({ PartNumber: p.PartNumber, ETag: p.ETag.replace(/"/g, '') }));
  }

  async getDownloadUrl(userId, fileId) {
    try {
      // 1. Fetch file metadata from metadata-service
      let metadataRes;
      try {
        metadataRes = await axios.get(`${METADATA_URL}/metadata/files/${fileId}`, {
          headers: { 'X-User-Id': userId, 'X-Api-Key': INTERNAL_KEY }
        });
      } catch (metaErr) {
        const status = metaErr.response?.status;
        const msg = metaErr.response?.data?.error || metaErr.message;
        console.error(`[getDownloadUrl] Metadata lookup failed — fileId=${fileId} userId=${userId} status=${status} msg=${msg}`);
        const err = new Error(status === 404 ? 'File not found' : 'Failed to fetch file metadata');
        err.status = status === 404 ? 404 : 502;
        throw err;
      }

      const file = metadataRes.data;

      if (!file || !file.storage_key) {
        throw new Error('File metadata or storage key not found');
      }

      // 2. Generate presigned GET URL
      const publicS3Client = buildPublicS3Client();

      const getCmd = new GetObjectCommand({
        Bucket: BUCKET,
        Key: file.storage_key,
        ResponseContentDisposition: `inline; filename="${encodeURIComponent(file.name)}"`
      });

      const url = await getSignedUrl(publicS3Client, getCmd, { expiresIn: 3600 });
      return { url };
    } catch (err) {
      // Re-throw errors with a clean status (already set by inner catch or upstream)
      if (!err.status) err.status = 500;
      throw err;
    }
  }
}

module.exports = new FileService();
