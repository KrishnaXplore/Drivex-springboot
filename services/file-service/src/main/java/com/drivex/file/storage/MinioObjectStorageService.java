package com.drivex.file.storage;

import com.drivex.file.dto.FileDtos.PresignedPartUrl;
import com.drivex.file.dto.FileDtos.UploadPartInput;
import com.google.common.collect.HashMultimap;
import com.google.common.collect.Multimap;
import io.minio.CreateMultipartUploadResponse;
import io.minio.GetPresignedObjectUrlArgs;
import io.minio.ListPartsResponse;
import io.minio.MinioAsyncClient;
import io.minio.MinioClient;
import io.minio.errors.InsufficientDataException;
import io.minio.errors.InternalException;
import io.minio.errors.XmlParserException;
import io.minio.http.Method;
import io.minio.messages.Part;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

@Service
public class MinioObjectStorageService implements ObjectStorageService {

    private final MultipartMinioAsyncClient internalClient;
    private final MinioClient publicPresignerClient;
    private final String bucket;
    private final String region;

    public MinioObjectStorageService(
            @Value("${drivex.s3.endpoint:}") String endpoint,
            @Value("${drivex.s3.public-endpoint:}") String publicEndpoint,
            @Value("${drivex.s3.region:us-east-1}") String region,
            @Value("${drivex.s3.access-key:admin}") String accessKey,
            @Value("${drivex.s3.secret-key:super_secret_password}") String secretKey,
            @Value("${drivex.s3.bucket:drivex-storage}") String bucket) {
        this.bucket = bucket;
        this.region = region;

        String resolvedInternal = hasText(endpoint)
                ? endpoint
                : "https://s3." + region + ".amazonaws.com";
        String resolvedPublic = hasText(publicEndpoint)
                ? publicEndpoint
                : resolvedInternal;

        this.internalClient = new MultipartMinioAsyncClient(
                MinioAsyncClient.builder()
                        .endpoint(resolvedInternal)
                        .region(region)
                        .credentials(accessKey, secretKey)
                        .build());

        this.publicPresignerClient = MinioClient.builder()
                .endpoint(resolvedPublic)
                .region(region)
                .credentials(accessKey, secretKey)
                .build();
    }

    @Override
    public String createMultipartUpload(String objectKey, String mimeType) {
        try {
            Multimap<String, String> headers = HashMultimap.create();
            if (hasText(mimeType)) {
                headers.put("Content-Type", mimeType);
            }
            CreateMultipartUploadResponse response = internalClient
                    .createMultipartUploadAsync(bucket, region, objectKey, headers, null)
                    .get();
            return response.result().uploadId();
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to initiate multipart upload for " + objectKey, ex);
        }
    }

    @Override
    public List<PresignedPartUrl> generatePresignedPartUrls(String objectKey, String uploadId, int totalParts) {
        List<PresignedPartUrl> urls = new ArrayList<>(totalParts);
        try {
            for (int i = 1; i <= totalParts; i++) {
                String url = publicPresignerClient.getPresignedObjectUrl(
                        GetPresignedObjectUrlArgs.builder()
                                .method(Method.PUT)
                                .bucket(bucket)
                                .object(objectKey)
                                .expiry(1, TimeUnit.HOURS)
                                .extraQueryParams(Map.of(
                                        "uploadId", uploadId,
                                        "partNumber", String.valueOf(i)))
                                .build());
                urls.add(new PresignedPartUrl(i, url));
            }
            return urls;
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to generate presigned part URLs for " + objectKey, ex);
        }
    }

    @Override
    public void completeMultipartUpload(String objectKey, String uploadId, List<UploadPartInput> parts) {
        try {
            Part[] minioParts = parts.stream()
                    .sorted(Comparator.comparingInt(UploadPartInput::partNumber))
                    .map(p -> new Part(p.partNumber(), p.eTag()))
                    .toArray(Part[]::new);

            internalClient.completeMultipartUploadAsync(
                            bucket, region, objectKey, uploadId, minioParts, null, null)
                    .get();
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to complete multipart upload for " + objectKey, ex);
        }
    }

    @Override
    public void abortMultipartUpload(String objectKey, String uploadId) {
        try {
            internalClient.abortMultipartUploadAsync(bucket, region, objectKey, uploadId, null, null).get();
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to abort multipart upload for " + objectKey, ex);
        }
    }

    @Override
    public List<UploadPartInput> listUploadedParts(String objectKey, String uploadId) {
        try {
            ListPartsResponse response = internalClient
                    .listPartsAsync(bucket, region, objectKey, null, null, uploadId, null, null)
                    .get();
            List<Part> partList = response.result().partList();
            if (partList == null) {
                return List.of();
            }
            return partList.stream()
                    .map(p -> new UploadPartInput(p.etag().replace("\"", ""), p.partNumber()))
                    .toList();
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to list uploaded parts for " + objectKey, ex);
        }
    }

    @Override
    public String generatePresignedDownloadUrl(String objectKey, String filename) {
        try {
            String encoded = URLEncoder.encode(filename, StandardCharsets.UTF_8).replace("+", "%20");
            return publicPresignerClient.getPresignedObjectUrl(
                    GetPresignedObjectUrlArgs.builder()
                            .method(Method.GET)
                            .bucket(bucket)
                            .object(objectKey)
                            .expiry(1, TimeUnit.HOURS)
                            .extraQueryParams(Map.of(
                                    "response-content-disposition", "inline; filename=\"" + encoded + "\""))
                            .build());
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to generate presigned download URL for " + objectKey, ex);
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    /**
     * Exposes MinIO Java SDK's protected multipart upload operations.
     */
    private static final class MultipartMinioAsyncClient extends MinioAsyncClient {

        MultipartMinioAsyncClient(MinioAsyncClient delegate) {
            super(delegate);
        }

        @Override
        public java.util.concurrent.CompletableFuture<CreateMultipartUploadResponse> createMultipartUploadAsync(
                String bucketName,
                String region,
                String objectName,
                Multimap<String, String> headers,
                Multimap<String, String> extraQueryParams)
                throws InsufficientDataException, InternalException, InvalidKeyException, IOException, NoSuchAlgorithmException, XmlParserException {
            return super.createMultipartUploadAsync(bucketName, region, objectName, headers, extraQueryParams);
        }

        @Override
        public java.util.concurrent.CompletableFuture<io.minio.ObjectWriteResponse> completeMultipartUploadAsync(
                String bucketName,
                String region,
                String objectName,
                String uploadId,
                Part[] parts,
                Multimap<String, String> extraHeaders,
                Multimap<String, String> extraQueryParams)
                throws InsufficientDataException, InternalException, InvalidKeyException, IOException, NoSuchAlgorithmException, XmlParserException {
            return super.completeMultipartUploadAsync(
                    bucketName, region, objectName, uploadId, parts, extraHeaders, extraQueryParams);
        }

        @Override
        public java.util.concurrent.CompletableFuture<io.minio.AbortMultipartUploadResponse> abortMultipartUploadAsync(
                String bucketName,
                String region,
                String objectName,
                String uploadId,
                Multimap<String, String> extraHeaders,
                Multimap<String, String> extraQueryParams)
                throws InsufficientDataException, InternalException, InvalidKeyException, IOException, NoSuchAlgorithmException, XmlParserException {
            return super.abortMultipartUploadAsync(
                    bucketName, region, objectName, uploadId, extraHeaders, extraQueryParams);
        }

        @Override
        public java.util.concurrent.CompletableFuture<ListPartsResponse> listPartsAsync(
                String bucketName,
                String region,
                String objectName,
                Integer maxParts,
                Integer partNumberMarker,
                String uploadId,
                Multimap<String, String> extraHeaders,
                Multimap<String, String> extraQueryParams)
                throws InsufficientDataException, InternalException, InvalidKeyException, IOException, NoSuchAlgorithmException, XmlParserException {
            return super.listPartsAsync(
                    bucketName, region, objectName, maxParts, partNumberMarker, uploadId, extraHeaders, extraQueryParams);
        }
    }
}
