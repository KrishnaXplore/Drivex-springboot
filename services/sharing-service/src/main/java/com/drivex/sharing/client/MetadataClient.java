package com.drivex.sharing.client;

import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;

import java.util.Map;

@FeignClient(name = "metadata-service", fallbackFactory = MetadataClientFallbackFactory.class)
public interface MetadataClient {

    @GetMapping("/metadata/files/{id}")
    Map<String, Object> getFileById(
            @PathVariable("id") Long fileId,
            @RequestHeader("X-Api-Key") String apiKey,
            @RequestHeader("X-User-Id") Long userId);
}
