package com.drivex.auth.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.OffsetDateTime;

public final class AuthDtos {

    private AuthDtos() {}

    public record AuthRequest(
            @NotBlank(message = "Email is required")
            @Email(message = "Invalid email format")
            String email,

            @NotBlank(message = "Password is required")
            @Size(min = 6, message = "Password must be at least 6 characters long")
            String password,

            String name
    ) {}

    public record RefreshRequest(
            @NotBlank(message = "Refresh token is required")
            String refreshToken
    ) {}

    public record UserResponse(
            Long id,
            String email,
            @JsonProperty("created_at") OffsetDateTime createdAt
    ) {}

    public record RegisterResponse(
            String message,
            UserResponse user
    ) {}

    public record TokenResponse(
            String accessToken,
            String refreshToken
    ) {}

    public record AccessTokenResponse(
            String accessToken
    ) {}

    public record VerifyResponse(
            Long userId,
            String email
    ) {}
}
