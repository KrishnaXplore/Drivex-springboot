package com.drivex.file.client;

import com.drivex.file.dto.FileDtos.CreateMetadataFileRequest;
import com.drivex.file.dto.FileDtos.MetadataFileDto;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;

@FeignClient(name = "metadata-service", fallbackFactory = MetadataClientFallbackFactory.class)
public interface MetadataClient {

    @GetMapping("/metadata/files/hash/{hash}")
    MetadataFileDto getFileByHash(
            @PathVariable("hash") String hash,
            @RequestHeader("X-Api-Key") String apiKey,
            @RequestHeader("X-User-Id") Long userId);

    @PostMapping("/metadata/files")
    MetadataFileDto createFile(
            @RequestBody CreateMetadataFileRequest request,
            @RequestHeader("X-Api-Key") String apiKey,
            @RequestHeader("X-User-Id") Long userId);

    @PatchMapping("/metadata/files/{id}/commit")
    MetadataFileDto commitFile(
            @PathVariable("id") Long fileId,
            @RequestHeader("X-Api-Key") String apiKey,
            @RequestHeader("X-User-Id") Long userId);

    @GetMapping("/metadata/files/{id}")
    MetadataFileDto getFileById(
            @PathVariable("id") Long fileId,
            @RequestHeader("X-Api-Key") String apiKey,
            @RequestHeader("X-User-Id") Long userId);
}
