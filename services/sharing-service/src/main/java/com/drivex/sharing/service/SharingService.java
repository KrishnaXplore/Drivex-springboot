package com.drivex.sharing.service;

import com.drivex.sharing.client.MetadataClient;
import com.drivex.sharing.dto.SharingDtos.CreateShareRequest;
import com.drivex.sharing.entity.Share;
import com.drivex.sharing.exception.ApiException;
import com.drivex.sharing.repository.ShareRepository;
import feign.FeignException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Service
public class SharingService {

    private final ShareRepository shareRepository;
    private final MetadataClient metadataClient;
    private final String internalApiKey;

    public SharingService(
            ShareRepository shareRepository,
            MetadataClient metadataClient,
            @Value("${drivex.internal-api-key:}") String internalApiKey) {
        this.shareRepository = shareRepository;
        this.metadataClient = metadataClient;
        this.internalApiKey = internalApiKey == null ? "" : internalApiKey;
    }

    @Transactional
    public Share createShare(Long ownerId, CreateShareRequest req) {
        if ("file".equals(req.resourceType())) {
            try {
                metadataClient.getFileById(req.resourceId(), internalApiKey, ownerId);
            } catch (FeignException.NotFound ex) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Resource not found or not owned by user");
            }
        }

        Share share = new Share();
        share.setResourceType(req.resourceType());
        share.setResourceId(req.resourceId());
        share.setOwnerId(ownerId);
        share.setSharedWithUserId(req.sharedWithUserId());
        share.setPermission(req.permission() != null ? req.permission() : "VIEW");
        share.setExpiresAt(req.expiresAt());

        if (req.sharedWithUserId() == null) {
            share.setShareToken(UUID.randomUUID().toString().replace("-", ""));
        }
        return shareRepository.save(share);
    }

    @Transactional(readOnly = true)
    public List<Share> getSharedWithUser(Long userId) {
        return shareRepository.findBySharedWithUserIdOrderByCreatedAtDesc(userId);
    }

    @Transactional(readOnly = true)
    public List<Share> getSharedByUser(Long ownerId) {
        return shareRepository.findByOwnerIdOrderByCreatedAtDesc(ownerId);
    }

    @Transactional(readOnly = true)
    public Share resolvePublicLink(String token) {
        Share share = shareRepository.findByShareToken(token)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Share link not found"));
        if (share.getExpiresAt() != null && share.getExpiresAt().isBefore(OffsetDateTime.now())) {
            throw new ApiException(HttpStatus.GONE, "Share link has expired");
        }
        return share;
    }

    @Transactional
    public void revokeShare(Long shareId, Long ownerId) {
        Share share = shareRepository.findByIdAndOwnerId(shareId, ownerId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Share not found"));
        shareRepository.delete(share);
    }
}
