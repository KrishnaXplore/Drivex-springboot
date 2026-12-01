package com.drivex.metadata.service;

import com.drivex.metadata.config.RabbitConfig;
import com.drivex.metadata.dto.MetadataDtos.CreateFileRequest;
import com.drivex.metadata.dto.MetadataDtos.FolderDeletedEvent;
import com.drivex.metadata.entity.FileMetadata;
import com.drivex.metadata.entity.FileStatus;
import com.drivex.metadata.entity.Folder;
import com.drivex.metadata.exception.ApiException;
import com.drivex.metadata.repository.FileMetadataRepository;
import com.drivex.metadata.repository.FolderRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

@Service
public class MetadataService {

    private static final Logger log = LoggerFactory.getLogger(MetadataService.class);
    private static final Duration FOLDER_CACHE_TTL = Duration.ofHours(1);

    private final FileMetadataRepository fileRepository;
    private final FolderRepository folderRepository;
    private final StringRedisTemplate redisTemplate;
    private final RabbitTemplate rabbitTemplate;
    private final ObjectMapper objectMapper;

    public MetadataService(
            FileMetadataRepository fileRepository,
            FolderRepository folderRepository,
            StringRedisTemplate redisTemplate,
            RabbitTemplate rabbitTemplate,
            ObjectMapper objectMapper) {
        this.fileRepository = fileRepository;
        this.folderRepository = folderRepository;
        this.redisTemplate = redisTemplate;
        this.rabbitTemplate = rabbitTemplate;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public FileMetadata createFile(Long userId, CreateFileRequest req) {
        FileMetadata file = new FileMetadata();
        file.setUserId(userId);
        file.setFolderId(req.folderId());
        file.setName(req.name());
        file.setSizeBytes(req.sizeBytes());
        file.setMimeType(req.mimeType());
        file.setContentHash(req.contentHash());
        file.setStorageKey(req.storageKey());
        file.setStatus(FileStatus.staging);
        return fileRepository.save(file);
    }

    @Transactional(readOnly = true)
    public FileMetadata getFileByHash(String contentHash) {
        return fileRepository.findFirstByContentHashAndStatus(contentHash, FileStatus.committed)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "File not found"));
    }

    @Transactional(readOnly = true)
    public FileMetadata getFileById(Long fileId, Long userId) {
        return fileRepository.findByIdAndUserIdAndStatus(fileId, userId, FileStatus.committed)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "File not found"));
    }

    @Transactional
    public FileMetadata commitFile(Long userId, Long fileId) {
        int updated = fileRepository.markCommitted(fileId, userId);
        if (updated == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "File not found or already committed");
        }

        FileMetadata file = fileRepository.findByIdAndUserId(fileId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "File not found or already committed"));

        invalidateFolderCache(userId, file.getFolderId());

        try {
            long refs = fileRepository.countByStorageKeyAndUserIdAndStatus(
                    file.getStorageKey(), userId, FileStatus.committed);
            if (refs == 1L) {
                adjustStorage(userId, file.getSizeBytes());
            }
        } catch (Exception ex) {
            log.error("storage_used increment check failed: {}", ex.getMessage());
        }

        return file;
    }

    @Transactional(readOnly = true)
    public List<FileMetadata> listFilesInFolder(Long userId, String folderIdParam, int page, int limit) {
        String fId = (folderIdParam != null && !folderIdParam.equals("root")) ? folderIdParam : "root";
        String cacheKey = folderCacheKey(userId, fId);
        boolean useCache = (page == 1 && limit == 50);

        if (useCache) {
            try {
                String cached = redisTemplate.opsForValue().get(cacheKey);
                if (cached != null) {
                    return objectMapper.readValue(cached, new TypeReference<>() {});
                }
            } catch (Exception ex) {
                log.warn("Redis GET failed, serving from DB: {}", ex.getMessage());
            }
        }

        PageRequest pageable = PageRequest.of(page - 1, limit);
        List<FileMetadata> files;
        if ("root".equals(fId)) {
            files = fileRepository.findByUserIdAndFolderIdIsNullAndStatusOrderByCreatedAtDesc(
                    userId, FileStatus.committed, pageable);
        } else {
            Long folderId = parseFolderId(fId);
            files = fileRepository.findByUserIdAndFolderIdAndStatusOrderByCreatedAtDesc(
                    userId, folderId, FileStatus.committed, pageable);
        }

        if (useCache) {
            try {
                redisTemplate.opsForValue().set(cacheKey, objectMapper.writeValueAsString(files), FOLDER_CACHE_TTL);
            } catch (Exception ex) {
                log.warn("Redis SET failed, skipping cache write: {}", ex.getMessage());
            }
        }

        return files;
    }

    @Transactional
    public FileMetadata deleteFile(Long userId, Long fileId) {
        FileMetadata file = fileRepository.findByIdAndUserId(fileId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "File not found"));

        fileRepository.delete(file);
        fileRepository.flush();

        invalidateFolderCache(userId, file.getFolderId());

        if (file.getStatus() == FileStatus.committed) {
            try {
                long refs = fileRepository.countByStorageKeyAndUserIdAndStatus(
                        file.getStorageKey(), userId, FileStatus.committed);
                if (refs == 0L) {
                    adjustStorage(userId, -file.getSizeBytes());
                }
            } catch (Exception ex) {
                log.error("storage_used decrement check failed: {}", ex.getMessage());
            }
        }

        return file;
    }

    @Transactional(readOnly = true)
    public List<FileMetadata> searchFiles(Long userId, String query, int page, int limit) {
        return fileRepository.findByUserIdAndNameContainingIgnoreCaseAndStatusOrderByCreatedAtDesc(
                userId, query, FileStatus.committed, PageRequest.of(page - 1, limit));
    }

    @Transactional
    public Folder createFolder(Long userId, String name, Long parentId) {
        Folder folder = new Folder();
        folder.setUserId(userId);
        folder.setName(name);
        folder.setParentId(parentId);
        return folderRepository.save(folder);
    }

    @Transactional(readOnly = true)
    public List<Folder> listSubfolders(Long userId, String parentIdParam) {
        if (parentIdParam == null || "root".equals(parentIdParam)) {
            return folderRepository.findByUserIdAndParentIdIsNullOrderByNameAsc(userId);
        }
        return folderRepository.findByUserIdAndParentIdOrderByNameAsc(userId, parseFolderId(parentIdParam));
    }

    @Transactional
    public Folder deleteFolder(Long folderId, Long userId) {
        List<String> storageKeys = folderRepository.findFileStorageKeysInFolderTree(folderId, userId);
        List<Object[]> userObjects = folderRepository.findUserCommittedObjectsInFolderTree(folderId, userId);

        Folder folder = folderRepository.findByIdAndUserId(folderId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Folder not found"));

        folderRepository.delete(folder);
        folderRepository.flush();

        invalidateFolderCache(userId, folderId);

        if (storageKeys != null && !storageKeys.isEmpty()) {
            List<String> uniqueKeys = storageKeys.stream().distinct().toList();
            Set<String> stillReferenced = new HashSet<>(fileRepository.findReferencedStorageKeys(uniqueKeys));
            List<String> orphanedKeys = uniqueKeys.stream()
                    .filter(k -> !stillReferenced.contains(k))
                    .toList();
            if (!orphanedKeys.isEmpty()) {
                try {
                    rabbitTemplate.convertAndSend(
                            RabbitConfig.MAIN_EXCHANGE,
                            "folder.deleted",
                            new FolderDeletedEvent(folderId, orphanedKeys));
                } catch (Exception ex) {
                    log.warn("Failed to publish folder.deleted event: {}", ex.getMessage());
                }
            }
        }

        if (userObjects != null && !userObjects.isEmpty()) {
            try {
                List<String> keys = userObjects.stream()
                        .map(row -> (String) row[0])
                        .distinct()
                        .toList();
                Set<String> stillReferencedByUser = new HashSet<>(
                        fileRepository.findUserReferencedStorageKeys(keys, userId));
                long freedBytes = userObjects.stream()
                        .filter(row -> !stillReferencedByUser.contains((String) row[0]))
                        .mapToLong(row -> ((Number) row[1]).longValue())
                        .sum();
                if (freedBytes > 0) {
                    adjustStorage(userId, -freedBytes);
                }
            } catch (Exception ex) {
                log.error("storage_used folder-delete decrement failed: {}", ex.getMessage());
            }
        }

        return folder;
    }

    @Transactional(readOnly = true)
    public long getStorageUsage(Long userId) {
        String key = userMetadataKey(userId);
        try {
            Object cached = redisTemplate.opsForHash().get(key, "storage_used");
            if (cached != null) {
                return Long.parseLong(cached.toString());
            }
        } catch (Exception ex) {
            log.warn("Redis HGET failed, recomputing storage from DB: {}", ex.getMessage());
        }

        long used = fileRepository.computeStorageUsed(userId);
        try {
            redisTemplate.opsForHash().put(key, "storage_used", String.valueOf(used));
        } catch (Exception ignored) {
            // best-effort cache warm
        }
        return used;
    }

    private void adjustStorage(Long userId, long deltaBytes) {
        if (deltaBytes == 0) return;
        try {
            String key = userMetadataKey(userId);
            Long newVal = redisTemplate.opsForHash().increment(key, "storage_used", deltaBytes);
            if (newVal != null && newVal < 0) {
                redisTemplate.opsForHash().put(key, "storage_used", "0");
            }
        } catch (Exception ex) {
            log.error("storage_used adjust failed: {}", ex.getMessage());
        }
    }

    private void invalidateFolderCache(Long userId, Long folderId) {
        String fId = folderId == null ? "root" : String.valueOf(folderId);
        try {
            redisTemplate.delete(folderCacheKey(userId, fId));
        } catch (Exception ex) {
            log.warn("Redis DEL failed (stale cache possible): {}", ex.getMessage());
        }
    }

    private Long parseFolderId(String raw) {
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid folderId: " + raw);
        }
    }

    private static String folderCacheKey(Long userId, String fId) {
        return "user:" + userId + ":folder:" + fId + ":contents";
    }

    private static String userMetadataKey(Long userId) {
        return "user:" + userId + ":metadata";
    }
}
