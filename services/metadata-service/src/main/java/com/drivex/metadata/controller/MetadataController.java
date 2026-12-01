package com.drivex.metadata.controller;

import com.drivex.metadata.dto.MetadataDtos.CreateFileRequest;
import com.drivex.metadata.dto.MetadataDtos.CreateFolderRequest;
import com.drivex.metadata.dto.MetadataDtos.PagedResponse;
import com.drivex.metadata.entity.FileMetadata;
import com.drivex.metadata.entity.Folder;
import com.drivex.metadata.exception.ApiException;
import com.drivex.metadata.security.InternalAuthFilter;
import com.drivex.metadata.service.MetadataService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
public class MetadataController {

    private final MetadataService metadataService;

    public MetadataController(MetadataService metadataService) {
        this.metadataService = metadataService;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "metadata-service");
    }

    @GetMapping("/metadata/storage")
    public Map<String, Object> getStorageUsage(HttpServletRequest request) {
        long storageUsed = metadataService.getStorageUsage(currentUserId(request));
        return Map.of("storageUsed", storageUsed);
    }

    @GetMapping("/metadata/files/hash/{hash}")
    public FileMetadata getFileByHash(@PathVariable String hash) {
        return metadataService.getFileByHash(hash);
    }

    @GetMapping("/metadata/files/search")
    public PagedResponse<FileMetadata> searchFiles(
            HttpServletRequest request,
            @RequestParam(required = false) String q,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "50") int limit) {
        if (q == null || q.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Search query \"q\" is required");
        }
        int safePage = Math.max(1, page);
        int safeLimit = Math.min(100, Math.max(1, limit));
        List<FileMetadata> files = metadataService.searchFiles(currentUserId(request), q, safePage, safeLimit);
        return new PagedResponse<>(safePage, safeLimit, files);
    }

    @GetMapping("/metadata/files/{id}")
    public FileMetadata getFileById(HttpServletRequest request, @PathVariable Long id) {
        return metadataService.getFileById(id, currentUserId(request));
    }

    @PostMapping("/metadata/files")
    public ResponseEntity<FileMetadata> createFile(
            HttpServletRequest request,
            @Valid @RequestBody CreateFileRequest body) {
        FileMetadata created = metadataService.createFile(currentUserId(request), body);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PatchMapping("/metadata/files/{id}/commit")
    public FileMetadata commitFile(HttpServletRequest request, @PathVariable Long id) {
        return metadataService.commitFile(currentUserId(request), id);
    }

    @DeleteMapping("/metadata/files/{id}")
    public Map<String, Object> deleteFile(HttpServletRequest request, @PathVariable Long id) {
        FileMetadata deleted = metadataService.deleteFile(currentUserId(request), id);
        return Map.of("message", "File deleted", "file", deleted);
    }

    @GetMapping("/metadata/folders/{folderId}/files")
    public PagedResponse<FileMetadata> listFilesInFolder(
            HttpServletRequest request,
            @PathVariable String folderId,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "50") int limit) {
        int safePage = Math.max(1, page);
        int safeLimit = Math.min(100, Math.max(1, limit));
        List<FileMetadata> files = metadataService.listFilesInFolder(
                currentUserId(request), folderId, safePage, safeLimit);
        return new PagedResponse<>(safePage, safeLimit, files);
    }

    @PostMapping("/metadata/folders")
    public ResponseEntity<Folder> createFolder(
            HttpServletRequest request,
            @Valid @RequestBody CreateFolderRequest body) {
        Folder created = metadataService.createFolder(currentUserId(request), body.name().trim(), body.parentId());
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/metadata/folders/{parentId}/subfolders")
    public Map<String, List<Folder>> listSubfolders(
            HttpServletRequest request,
            @PathVariable String parentId) {
        return Map.of("data", metadataService.listSubfolders(currentUserId(request), parentId));
    }

    @DeleteMapping("/metadata/folders/{id}")
    public Map<String, Object> deleteFolder(HttpServletRequest request, @PathVariable Long id) {
        Folder deleted = metadataService.deleteFolder(id, currentUserId(request));
        return Map.of("message", "Folder deleted", "folder", deleted);
    }

    private Long currentUserId(HttpServletRequest request) {
        return (Long) request.getAttribute(InternalAuthFilter.ATTR_USER_ID);
    }
}
