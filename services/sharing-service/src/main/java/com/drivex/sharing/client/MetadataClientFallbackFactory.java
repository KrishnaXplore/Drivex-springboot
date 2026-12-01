package com.drivex.sharing.client;

import com.drivex.sharing.exception.ApiException;
import feign.FeignException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cloud.openfeign.FallbackFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.util.Map;

@Component
public class MetadataClientFallbackFactory implements FallbackFactory<MetadataClient> {

    private static final Logger log = LoggerFactory.getLogger(MetadataClientFallbackFactory.class);

    @Override
    public MetadataClient create(Throwable cause) {
        if (cause instanceof FeignException.NotFound notFound) {
            return (fileId, apiKey, userId) -> {
                throw notFound;
            };
        }
        log.warn("Circuit breaker fallback triggered for metadata-service: {}", cause.getMessage());
        return (fileId, apiKey, userId) -> {
            throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "Metadata service is temporarily unavailable; please retry shortly.");
        };
    }
}
