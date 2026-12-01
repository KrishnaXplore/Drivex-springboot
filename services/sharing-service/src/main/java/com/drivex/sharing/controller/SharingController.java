package com.drivex.sharing.controller;

import com.drivex.sharing.dto.SharingDtos.CreateShareRequest;
import com.drivex.sharing.entity.Share;
import com.drivex.sharing.security.InternalAuthFilter;
import com.drivex.sharing.service.SharingService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
public class SharingController {

    private final SharingService sharingService;

    public SharingController(SharingService sharingService) {
        this.sharingService = sharingService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "sharing-service");
    }

    @PostMapping("/sharing/shares")
    public ResponseEntity<Share> createShare(
            HttpServletRequest request,
            @Valid @RequestBody CreateShareRequest body) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(sharingService.createShare(currentUserId(request), body));
    }

    @GetMapping("/sharing/shares/shared-with-me")
    public Map<String, List<Share>> getSharedWithMe(HttpServletRequest request) {
        return Map.of("data", sharingService.getSharedWithUser(currentUserId(request)));
    }

    @GetMapping("/sharing/shares/by-me")
    public Map<String, List<Share>> getSharedByMe(HttpServletRequest request) {
        return Map.of("data", sharingService.getSharedByUser(currentUserId(request)));
    }

    @GetMapping("/sharing/links/{token}")
    public Share resolvePublicLink(@PathVariable String token) {
        return sharingService.resolvePublicLink(token);
    }

    @DeleteMapping("/sharing/shares/{id}")
    public Map<String, String> revokeShare(HttpServletRequest request, @PathVariable Long id) {
        sharingService.revokeShare(id, currentUserId(request));
        return Map.of("message", "Share revoked");
    }

    private Long currentUserId(HttpServletRequest request) {
        return (Long) request.getAttribute(InternalAuthFilter.ATTR_USER_ID);
    }
}
