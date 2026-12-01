package com.drivex.metadata.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Enforces internal API key and trusted X-User-Id header injected by the API Gateway or internal callers.
 */
@Component
public class InternalAuthFilter extends OncePerRequestFilter {

    public static final String ATTR_USER_ID = "drivex.userId";

    private final String internalApiKey;

    public InternalAuthFilter(@Value("${drivex.internal-api-key:}") String internalApiKey) {
        this.internalApiKey = internalApiKey == null ? "" : internalApiKey;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return !path.startsWith("/metadata");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        String apiKey = request.getHeader("X-Api-Key");
        if (!internalApiKey.equals(apiKey)) {
            writeError(response, HttpServletResponse.SC_FORBIDDEN, "Forbidden: Invalid Internal API Key");
            return;
        }

        String userIdHeader = request.getHeader("X-User-Id");
        if (userIdHeader == null || userIdHeader.isBlank()) {
            writeError(response, HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized: Missing X-User-Id header");
            return;
        }

        try {
            long userId = Long.parseLong(userIdHeader.trim());
            request.setAttribute(ATTR_USER_ID, userId);
        } catch (NumberFormatException ex) {
            writeError(response, HttpServletResponse.SC_UNAUTHORIZED, "Unauthorized: Invalid X-User-Id header");
            return;
        }

        filterChain.doFilter(request, response);
    }

    private void writeError(HttpServletResponse response, int status, String message) throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write("{\"error\":\"" + message + "\"}");
    }
}
