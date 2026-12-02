package com.drivex.gateway.filter;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;

/**
 * Verifies JWT access tokens at the edge for protected routes, injects the
 * trusted X-User-Id and X-Api-Key headers downstream, and strips Authorization.
 */
@Component
public class JwtAuthGlobalFilter implements GlobalFilter, Ordered {

    private final SecretKey signingKey;
    private final String internalApiKey;
    private final ObjectMapper objectMapper;

    public JwtAuthGlobalFilter(
            @Value("${drivex.jwt.secret:dev_access_secret}") String jwtSecret,
            @Value("${drivex.internal-api-key:}") String internalApiKey,
            ObjectMapper objectMapper) {
        byte[] raw = jwtSecret.getBytes(StandardCharsets.UTF_8);
        byte[] padded = raw.length >= 32 ? raw : Arrays.copyOf(raw, 32);
        this.signingKey = new SecretKeySpec(padded, "HmacSHA256");
        this.internalApiKey = internalApiKey == null ? "" : internalApiKey;
        this.objectMapper = objectMapper;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        ServerHttpRequest request = exchange.getRequest();
        String path = request.getURI().getPath();

        if (HttpMethod.OPTIONS.equals(request.getMethod()) || isInfraPath(path)) {
            return chain.filter(exchange);
        }

        if (isPublicAuthPath(path)) {
            ServerHttpRequest mutated = request.mutate()
                    .header("X-Api-Key", internalApiKey)
                    .build();
            return chain.filter(exchange.mutate().request(mutated).build());
        }

        String authHeader = request.getHeaders().getFirst(HttpHeaders.AUTHORIZATION);
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            return writeError(exchange.getResponse(), HttpStatus.UNAUTHORIZED, "Access denied. No token provided.");
        }

        String token = authHeader.substring(7);
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(signingKey)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();

            Object userIdClaim = claims.get("userId");
            if (userIdClaim == null) {
                return writeError(exchange.getResponse(), HttpStatus.UNAUTHORIZED, "Invalid token.");
            }

            ServerHttpRequest mutated = request.mutate()
                    .headers(headers -> {
                        headers.remove(HttpHeaders.AUTHORIZATION);
                        headers.set("X-Api-Key", internalApiKey);
                        headers.set("X-User-Id", String.valueOf(userIdClaim));
                    })
                    .build();

            return chain.filter(exchange.mutate().request(mutated).build());
        } catch (ExpiredJwtException ex) {
            return writeError(exchange.getResponse(), HttpStatus.UNAUTHORIZED, "Token expired.");
        } catch (JwtException | IllegalArgumentException ex) {
            return writeError(exchange.getResponse(), HttpStatus.UNAUTHORIZED, "Invalid token.");
        }
    }

    private boolean isPublicAuthPath(String path) {
        return path.equals("/api/auth") || path.startsWith("/api/auth/");
    }

    private boolean isInfraPath(String path) {
        return path.equals("/health") || path.startsWith("/actuator");
    }

    private Mono<Void> writeError(ServerHttpResponse response, HttpStatus status, String message) {
        response.setStatusCode(status);
        response.getHeaders().setContentType(MediaType.APPLICATION_JSON);
        byte[] bytes;
        try {
            bytes = objectMapper.writeValueAsBytes(Map.of("error", message));
        } catch (JsonProcessingException e) {
            bytes = ("{\"error\":\"" + message + "\"}").getBytes(StandardCharsets.UTF_8);
        }
        DataBuffer buffer = response.bufferFactory().wrap(bytes);
        return response.writeWith(Mono.just(buffer));
    }

    @Override
    public int getOrder() {
        return -100;
    }
}
