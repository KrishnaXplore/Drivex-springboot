package com.drivex.file.client;

import com.drivex.file.dto.FileDtos.CreateMetadataFileRequest;
import com.drivex.file.dto.FileDtos.MetadataFileDto;
import com.drivex.file.exception.ApiException;
import feign.FeignException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cloud.openfeign.FallbackFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * Resilience4j circuit breaker fallback when metadata-service is unreachable or open.
 * Preserves 404 Not Found responses so normal deduplication/missing-file flows still work.
 */
@Component
public class MetadataClientFallbackFactory implements FallbackFactory<MetadataClient> {

    private static final Logger log = LoggerFactory.getLogger(MetadataClientFallbackFactory.class);

    @Override
    public MetadataClient create(Throwable cause) {
        if (cause instanceof FeignException.NotFound notFound) {
            return new MetadataClient() {
                @Override
                public MetadataFileDto getFileByHash(String hash, String apiKey, Long userId) {
                    throw notFound;
                }

                @Override
                public MetadataFileDto createFile(CreateMetadataFileRequest request, String apiKey, Long userId) {
                    throw notFound;
                }

                @Override
                public MetadataFileDto commitFile(Long fileId, String apiKey, Long userId) {
                    throw notFound;
                }

                @Override
                public MetadataFileDto getFileById(Long fileId, String apiKey, Long userId) {
                    throw notFound;
                }
            };
        }

        log.warn("Circuit breaker fallback triggered for metadata-service: {}", cause.getMessage());
        ApiException unavailable = new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "Metadata service is temporarily unavailable; please retry shortly.");

        return new MetadataClient() {
            @Override
            public MetadataFileDto getFileByHash(String hash, String apiKey, Long userId) {
                throw unavailable;
            }

            @Override
            public MetadataFileDto createFile(CreateMetadataFileRequest request, String apiKey, Long userId) {
                throw unavailable;
            }

            @Override
            public MetadataFileDto commitFile(Long fileId, String apiKey, Long userId) {
                throw unavailable;
            }

            @Override
            public MetadataFileDto getFileById(Long fileId, String apiKey, Long userId) {
                throw unavailable;
            }
        };
    }
}
