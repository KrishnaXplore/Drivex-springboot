package com.drivex.file.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;

import java.util.List;

public final class FileDtos {

    private FileDtos() {}

    public record InitUploadRequest(
            @NotBlank(message = "name is required") String name,
            @NotNull @Min(0) Long sizeBytes,
            String mimeType,
            @NotBlank(message = "contentHash is required") String contentHash,
            Long folderId,
            @Positive Long chunkSize
    ) {}

    public record UploadPartInput(
            @JsonProperty("ETag") @NotBlank String eTag,
            @JsonProperty("PartNumber") @NotNull @Positive Integer partNumber
    ) {}

    public record CompleteUploadRequest(
            @NotNull @Positive Long fileId,
            @NotBlank String uploadId,
            @NotBlank String storageKey,
            @NotEmpty @Valid List<UploadPartInput> parts
    ) {}

    public record AbortUploadRequest(
            @NotBlank String uploadId,
            @NotBlank String storageKey
    ) {}

    public record RefreshUrlsRequest(
            @NotBlank String uploadId,
            @NotBlank String storageKey,
            @NotNull @Positive Integer totalParts
    ) {}

    public record ListPartsRequest(
            @NotBlank String uploadId,
            @NotBlank String storageKey
    ) {}

    public record PresignedPartUrl(
            int partNumber,
            String url
    ) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record InitUploadResponse(
            boolean deduplicated,
            MetadataFileDto file,
            Long fileId,
            String uploadId,
            String storageKey,
            List<PresignedPartUrl> presignedUrls
    ) {}

    public record CreateMetadataFileRequest(
            String name,
            Long sizeBytes,
            String mimeType,
            String contentHash,
            String storageKey,
            Long folderId
    ) {}

    public record MetadataFileDto(
            Long id,
            @JsonProperty("user_id") Long userId,
            @JsonProperty("folder_id") Long folderId,
            String name,
            @JsonProperty("size_bytes") Long sizeBytes,
            @JsonProperty("mime_type") String mimeType,
            @JsonProperty("content_hash") String contentHash,
            @JsonProperty("storage_key") String storageKey,
            String status,
            @JsonProperty("created_at") String createdAt
    ) {}

    public record FileUploadedEvent(
            Long fileId,
            Long ownerId,
            Long sizeBytes,
            String mimeType,
            String objectKey
    ) {}
}
