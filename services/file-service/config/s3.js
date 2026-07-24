const { S3Client } = require('@aws-sdk/client-s3');

const config = {
  region: process.env.AWS_REGION || 'us-east-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'admin',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'super_secret_password',
  },
};

// Only set endpoint + forcePathStyle for MinIO (local dev)
if (process.env.S3_ENDPOINT) {
  config.endpoint = process.env.S3_ENDPOINT;
  config.forcePathStyle = true;
}

const s3Client = new S3Client(config);

module.exports = s3Client;
