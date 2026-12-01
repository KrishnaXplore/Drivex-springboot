package com.drivex.metadata.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.util.List;

public final class MetadataDtos {

    private MetadataDtos() {}

    public record CreateFileRequest(
            @NotBlank(message = "Filename is required")
            @Size(max = 255)
            String name,

            @NotNull
            @Positive(message = "sizeBytes must be positive")
            Long sizeBytes,

            @NotBlank(message = "mimeType is required")
            String mimeType,

            @NotBlank
            @Size(min = 64, max = 64, message = "Hash must be 64 characters")
            String contentHash,

            @NotBlank(message = "storageKey is required")
            String storageKey,

            Long folderId
    ) {}

    public record CreateFolderRequest(
            @NotBlank(message = "Folder name is required")
            String name,
            Long parentId
    ) {}

    public record PagedResponse<T>(
            int page,
            int limit,
            List<T> data
    ) {}

    public record FolderDeletedEvent(
            Long folderId,
            List<String> storageKeys
    ) {}
}
