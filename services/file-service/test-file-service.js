const axios = require('axios');
const fs = require('fs');
const crypto = require('crypto');

const FILE_SERVICE_URL = 'http://localhost:8082/files';
const USER_HEADERS = { 'X-User-Id': '1' };

async function runTest() {
  console.log('--- Phase 3: File Service E2E Test ---');

  const fileContent = 'Hello, this is a test file to verify multipart uploads to MinIO.';
  const sizeBytes = Buffer.byteLength(fileContent);
  const contentHash = crypto.createHash('sha256').update(fileContent).digest('hex');

  try {
    console.log(`\n1. Initializing upload for new file (Hash: ${contentHash})...`);
    const initRes = await axios.post(`${FILE_SERVICE_URL}/upload/init`, {
      name: 'test-upload.txt',
      sizeBytes,
      mimeType: 'text/plain',
      contentHash
    }, { headers: USER_HEADERS });
    
    console.log('Init Response:', initRes.data);

    if (initRes.data.deduplicated) {
      console.log('Error: Expected a fresh upload, got deduplicated.');
      return;
    }

    const { fileId, uploadId, storageKey, presignedUrls } = initRes.data;

    console.log('\n2. Uploading data to MinIO via Pre-signed URL...');
    const url = presignedUrls[0].url; // Only 1 chunk since it's small
    const uploadRes = await axios.put(url, fileContent, {
      headers: { 'Content-Type': 'text/plain' }
    });
    
    // AWS S3 (and MinIO) return the ETag in headers surrounded by quotes
    const eTag = uploadRes.headers.etag.replace(/"/g, ''); 
    console.log(`Uploaded! ETag: ${eTag}`);

    console.log('\n3. Completing the Multipart Upload...');
    const completeRes = await axios.post(`${FILE_SERVICE_URL}/upload/complete`, {
      fileId,
      uploadId,
      storageKey,
      parts: [{ PartNumber: 1, ETag: eTag }]
    }, { headers: USER_HEADERS });

    console.log('Complete Response:', completeRes.data);

    console.log('\n4. Testing Zero-Cost Deduplication...');
    // We try to upload the exact same file content
    const dedupRes = await axios.post(`${FILE_SERVICE_URL}/upload/init`, {
      name: 'copy_of_test-upload.txt',
      sizeBytes,
      mimeType: 'text/plain',
      contentHash // SAME HASH!
    }, { headers: USER_HEADERS });
    
    console.log('Deduplication Response:', dedupRes.data);
    
    if (dedupRes.data.deduplicated) {
      console.log('\n✅ SUCCESS: File was instantly deduplicated without hitting S3 again!');
    } else {
      console.log('\n❌ ERROR: File failed to deduplicate.');
    }

  } catch (error) {
    console.error('Test failed:', error.response?.data || error.message);
  }
}

runTest();
