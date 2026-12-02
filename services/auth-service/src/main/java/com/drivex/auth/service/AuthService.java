package com.drivex.auth.service;

import com.drivex.auth.dto.AuthDtos.AccessTokenResponse;
import com.drivex.auth.dto.AuthDtos.TokenResponse;
import com.drivex.auth.dto.AuthDtos.UserResponse;
import com.drivex.auth.dto.AuthDtos.VerifyResponse;
import com.drivex.auth.entity.User;
import com.drivex.auth.exception.ApiException;
import com.drivex.auth.repository.UserRepository;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.Date;

@Service
public class AuthService {

    private static final long ACCESS_TTL_MS = Duration.ofHours(1).toMillis();
    private static final long REFRESH_TTL_MS = Duration.ofDays(7).toMillis();

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final SecretKey accessKey;
    private final SecretKey refreshKey;

    public AuthService(
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            @Value("${drivex.jwt.access-secret:dev_access_secret}") String accessSecret,
            @Value("${drivex.jwt.refresh-secret:dev_refresh_secret}") String refreshSecret) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.accessKey = toHmacKey(accessSecret);
        this.refreshKey = toHmacKey(refreshSecret);
    }

    private static SecretKey toHmacKey(String secret) {
        byte[] raw = secret.getBytes(StandardCharsets.UTF_8);
        byte[] padded = raw.length >= 32 ? raw : Arrays.copyOf(raw, 32);
        return new SecretKeySpec(padded, "HmacSHA256");
    }

    @Transactional
    public UserResponse registerUser(String email, String password) {
        User user = new User();
        user.setEmail(email);
        user.setPasswordHash(passwordEncoder.encode(password));
        User saved = userRepository.save(user);
        return new UserResponse(saved.getId(), saved.getEmail(), saved.getCreatedAt());
    }

    @Transactional(readOnly = true)
    public TokenResponse loginUser(String email, String password) {
        User user = userRepository.findByEmail(email)
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Invalid credentials"));

        if (!passwordEncoder.matches(password, user.getPasswordHash())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid credentials");
        }

        String accessToken = buildToken(user.getId(), user.getEmail(), ACCESS_TTL_MS, accessKey);
        String refreshToken = buildToken(user.getId(), user.getEmail(), REFRESH_TTL_MS, refreshKey);
        return new TokenResponse(accessToken, refreshToken);
    }

    public AccessTokenResponse refreshUserToken(String refreshToken) {
        try {
            Claims claims = parseClaims(refreshToken, refreshKey);
            Long userId = ((Number) claims.get("userId")).longValue();
            String email = claims.get("email", String.class);
            String newAccessToken = buildToken(userId, email, ACCESS_TTL_MS, accessKey);
            return new AccessTokenResponse(newAccessToken);
        } catch (JwtException | IllegalArgumentException | NullPointerException ex) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Invalid or expired refresh token");
        }
    }

    public VerifyResponse verifyUserToken(String token) {
        try {
            Claims claims = parseClaims(token, accessKey);
            Long userId = ((Number) claims.get("userId")).longValue();
            String email = claims.get("email", String.class);
            return new VerifyResponse(userId, email);
        } catch (JwtException | IllegalArgumentException | NullPointerException ex) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid or expired access token");
        }
    }

    private String buildToken(Long userId, String email, long ttlMs, SecretKey key) {
        long now = System.currentTimeMillis();
        return Jwts.builder()
                .claim("userId", userId)
                .claim("email", email)
                .issuedAt(new Date(now))
                .expiration(new Date(now + ttlMs))
                .signWith(key)
                .compact();
    }

    private Claims parseClaims(String token, SecretKey key) {
        return Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }
}
