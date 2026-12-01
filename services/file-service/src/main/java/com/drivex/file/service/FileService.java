package com.drivex.file.service;

import com.drivex.file.client.MetadataClient;
import com.drivex.file.config.RabbitConfig;
import com.drivex.file.dto.FileDtos.CompleteUploadRequest;
import com.drivex.file.dto.FileDtos.CreateMetadataFileRequest;
import com.drivex.file.dto.FileDtos.FileUploadedEvent;
import com.drivex.file.dto.FileDtos.InitUploadRequest;
import com.drivex.file.dto.FileDtos.InitUploadResponse;
import com.drivex.file.dto.FileDtos.MetadataFileDto;
import com.drivex.file.dto.FileDtos.PresignedPartUrl;
import com.drivex.file.dto.FileDtos.UploadPartInput;
import com.drivex.file.exception.ApiException;
import com.drivex.file.storage.ObjectStorageService;
import feign.FeignException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.UUID;

@Service
public class FileService {

    private static final Logger log = LoggerFactory.getLogger(FileService.class);
    private static final long MIN_CHUNK = 5L * 1024 * 1024;
    private static final long MAX_CHUNK = 50L * 1024 * 1024;

    private final MetadataClient metadataClient;
    private final ObjectStorageService storageService;
    private final RabbitTemplate rabbitTemplate;
    private final String internalApiKey;

    public FileService(
            MetadataClient metadataClient,
            ObjectStorageService storageService,
            RabbitTemplate rabbitTemplate,
            @Value("${drivex.internal-api-key:}") String internalApiKey) {
        this.metadataClient = metadataClient;
        this.storageService = storageService;
        this.rabbitTemplate = rabbitTemplate;
        this.internalApiKey = internalApiKey == null ? "" : internalApiKey;
    }

    public InitUploadResponse initUpload(Long userId, InitUploadRequest req) {
        try {
            MetadataFileDto existing = metadataClient.getFileByHash(req.contentHash(), internalApiKey, userId);
            if (existing != null && existing.storageKey() != null) {
                MetadataFileDto created = metadataClient.createFile(
                        new CreateMetadataFileRequest(
                                req.name(),
                                req.sizeBytes(),
                                req.mimeType(),
                                req.contentHash(),
                                existing.storageKey(),
                                req.folderId()),
                        internalApiKey,
                        userId);

                MetadataFileDto committed = metadataClient.commitFile(created.id(), internalApiKey, userId);
                publishFileUploaded(committed, existing.storageKey(), userId);

                return new InitUploadResponse(true, committed, null, null, null, null);
            }
        } catch (FeignException.NotFound ignored) {
            // No deduplicated object exists; proceed with multipart upload
        }

        String storageKey = "user_" + userId + "/" + UUID.randomUUID() + "_" + req.name();
        String uploadId = storageService.createMultipartUpload(storageKey, req.mimeType());

        long requestedChunk = req.chunkSize() != null ? req.chunkSize() : MIN_CHUNK;
        long chunkSize = Math.min(MAX_CHUNK, Math.max(MIN_CHUNK, requestedChunk));
        int numChunks = Math.max(1, (int) Math.ceil((double) req.sizeBytes() / chunkSize));

        List<PresignedPartUrl> presignedUrls = storageService.generatePresignedPartUrls(
                storageKey, uploadId, numChunks);

        MetadataFileDto stagingFile = metadataClient.createFile(
                new CreateMetadataFileRequest(
                        req.name(),
                        req.sizeBytes(),
                        req.mimeType(),
                        req.contentHash(),
                        storageKey,
                        req.folderId()),
                internalApiKey,
                userId);

        return new InitUploadResponse(
                false, null, stagingFile.id(), uploadId, storageKey, presignedUrls);
    }

    public MetadataFileDto completeUpload(Long userId, CompleteUploadRequest req) {
        storageService.completeMultipartUpload(req.storageKey(), req.uploadId(), req.parts());
        MetadataFileDto committed = metadataClient.commitFile(req.fileId(), internalApiKey, userId);
        publishFileUploaded(committed, req.storageKey(), userId);
        return committed;
    }

    public void abortUpload(String uploadId, String storageKey) {
        storageService.abortMultipartUpload(storageKey, uploadId);
    }

    public List<PresignedPartUrl> refreshUploadUrls(String uploadId, String storageKey, int totalParts) {
        return storageService.generatePresignedPartUrls(storageKey, uploadId, totalParts);
    }

    public List<UploadPartInput> listUploadedParts(String uploadId, String storageKey) {
        return storageService.listUploadedParts(storageKey, uploadId);
    }

    public String getDownloadUrl(Long userId, Long fileId) {
        MetadataFileDto file;
        try {
            file = metadataClient.getFileById(fileId, internalApiKey, userId);
        } catch (FeignException.NotFound ex) {
            throw new ApiException(HttpStatus.NOT_FOUND, "File not found");
        } catch (FeignException ex) {
            log.error("Metadata lookup failed for fileId={} userId={} status={}", fileId, userId, ex.status());
            throw new ApiException(HttpStatus.BAD_GATEWAY, "Failed to fetch file metadata");
        }

        if (file == null || file.storageKey() == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "File metadata or storage key not found");
        }

        return storageService.generatePresignedDownloadUrl(file.storageKey(), file.name());
    }

    private void publishFileUploaded(MetadataFileDto file, String storageKey, Long userId) {
        try {
            rabbitTemplate.convertAndSend(
                    RabbitConfig.MAIN_EXCHANGE,
                    "file.uploaded",
                    new FileUploadedEvent(
                            file.id(),
                            userId,
                            file.sizeBytes(),
                            file.mimeType(),
                            storageKey));
        } catch (Exception ex) {
            log.error("Failed to publish file.uploaded event: {}", ex.getMessage());
        }
    }
}
