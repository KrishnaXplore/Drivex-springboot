package com.drivex.auth.controller;

import com.drivex.auth.dto.AuthDtos.AccessTokenResponse;
import com.drivex.auth.dto.AuthDtos.AuthRequest;
import com.drivex.auth.dto.AuthDtos.RefreshRequest;
import com.drivex.auth.dto.AuthDtos.RegisterResponse;
import com.drivex.auth.dto.AuthDtos.TokenResponse;
import com.drivex.auth.dto.AuthDtos.UserResponse;
import com.drivex.auth.dto.AuthDtos.VerifyResponse;
import com.drivex.auth.exception.ApiException;
import com.drivex.auth.service.AuthService;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "auth-service");
    }

    @PostMapping("/auth/register")
    public ResponseEntity<RegisterResponse> register(@Valid @RequestBody AuthRequest request) {
        UserResponse user = authService.registerUser(request.email(), request.password());
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(new RegisterResponse("User registered successfully", user));
    }

    @PostMapping("/auth/login")
    public ResponseEntity<TokenResponse> login(@Valid @RequestBody AuthRequest request) {
        return ResponseEntity.ok(authService.loginUser(request.email(), request.password()));
    }

    @PostMapping("/auth/refresh")
    public ResponseEntity<AccessTokenResponse> refresh(@Valid @RequestBody RefreshRequest request) {
        return ResponseEntity.ok(authService.refreshUserToken(request.refreshToken()));
    }

    @GetMapping("/auth/verify")
    public ResponseEntity<VerifyResponse> verify(
            @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authHeader) {
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Missing or invalid Authorization header");
        }
        String token = authHeader.substring(7);
        return ResponseEntity.ok(authService.verifyUserToken(token));
    }
}
