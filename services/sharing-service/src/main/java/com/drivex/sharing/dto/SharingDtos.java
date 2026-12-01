package com.drivex.sharing.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

import java.time.OffsetDateTime;

public final class SharingDtos {

    private SharingDtos() {}

    public record CreateShareRequest(
            @NotBlank @Pattern(regexp = "file|folder", message = "resourceType must be 'file' or 'folder'")
            String resourceType,
            @NotNull Long resourceId,
            Long sharedWithUserId,
            @Pattern(regexp = "VIEW|EDIT", message = "permission must be VIEW or EDIT")
            String permission,
            OffsetDateTime expiresAt
    ) {}
}
