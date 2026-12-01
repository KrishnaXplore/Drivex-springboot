package com.drivex.worker.service;

import io.minio.MinioClient;
import io.minio.RemoveObjectsArgs;
import io.minio.Result;
import io.minio.messages.DeleteError;
import io.minio.messages.DeleteObject;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class MinioStorageCleanupService implements StorageCleanupService {

    private static final Logger log = LoggerFactory.getLogger(MinioStorageCleanupService.class);
    private static final int BATCH_SIZE = 1000;

    private final MinioClient minioClient;
    private final String bucket;

    public MinioStorageCleanupService(
            @Value("${drivex.s3.endpoint:}") String endpoint,
            @Value("${drivex.s3.region:us-east-1}") String region,
            @Value("${drivex.s3.access-key:admin}") String accessKey,
            @Value("${drivex.s3.secret-key:super_secret_password}") String secretKey,
            @Value("${drivex.s3.bucket:drivex-storage}") String bucket) {
        this.bucket = bucket;
        String resolvedEndpoint = (endpoint != null && !endpoint.isBlank())
                ? endpoint
                : "https://s3." + region + ".amazonaws.com";

        this.minioClient = MinioClient.builder()
                .endpoint(resolvedEndpoint)
                .region(region)
                .credentials(accessKey, secretKey)
                .build();
    }

    @Override
    public void deleteObjects(List<String> storageKeys) {
        if (storageKeys == null || storageKeys.isEmpty()) {
            return;
        }
        for (int i = 0; i < storageKeys.size(); i += BATCH_SIZE) {
            List<DeleteObject> batch = storageKeys.subList(i, Math.min(i + BATCH_SIZE, storageKeys.size()))
                    .stream()
                    .map(DeleteObject::new)
                    .toList();

            Iterable<Result<DeleteError>> results = minioClient.removeObjects(
                    RemoveObjectsArgs.builder()
                            .bucket(bucket)
                            .objects(batch)
                            .build());
            for (Result<DeleteError> result : results) {
                try {
                    DeleteError error = result.get();
                    log.error("Failed to delete object {}: {}", error.objectName(), error.message());
                } catch (Exception ex) {
                    throw new IllegalStateException("Error while deleting objects from storage", ex);
                }
            }
        }
    }
}
