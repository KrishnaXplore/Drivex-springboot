package com.drivex.file.controller;

import com.drivex.file.dto.FileDtos.AbortUploadRequest;
import com.drivex.file.dto.FileDtos.CompleteUploadRequest;
import com.drivex.file.dto.FileDtos.InitUploadRequest;
import com.drivex.file.dto.FileDtos.InitUploadResponse;
import com.drivex.file.dto.FileDtos.ListPartsRequest;
import com.drivex.file.dto.FileDtos.MetadataFileDto;
import com.drivex.file.dto.FileDtos.PresignedPartUrl;
import com.drivex.file.dto.FileDtos.RefreshUrlsRequest;
import com.drivex.file.dto.FileDtos.UploadPartInput;
import com.drivex.file.security.InternalAuthFilter;
import com.drivex.file.service.FileService;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
public class FileController {

    private final FileService fileService;
    private final Counter uploadCounter;
    private final Counter downloadCounter;
    private final Counter uploadBytesCounter;

    public FileController(FileService fileService, MeterRegistry meterRegistry) {
        this.fileService = fileService;
        this.uploadCounter = Counter.builder("file_uploads_total_count")
                .description("Total number of file uploads initiated")
                .register(meterRegistry);
        this.downloadCounter = Counter.builder("file_downloads_total")
                .description("Total number of file download URL requests")
                .register(meterRegistry);
        this.uploadBytesCounter = Counter.builder("file_upload_bytes_total")
                .description("Total bytes successfully uploaded to S3/MinIO")
                .register(meterRegistry);
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "file-service");
    }

    @PostMapping("/files/upload/init")
    public InitUploadResponse initUpload(
            HttpServletRequest request,
            @Valid @RequestBody InitUploadRequest body) {
        uploadCounter.increment();
        return fileService.initUpload(currentUserId(request), body);
    }

    @PostMapping("/files/upload/complete")
    public MetadataFileDto completeUpload(
            HttpServletRequest request,
            @Valid @RequestBody CompleteUploadRequest body) {
        MetadataFileDto file = fileService.completeUpload(currentUserId(request), body);
        if (file != null && file.sizeBytes() != null) {
            uploadBytesCounter.increment(file.sizeBytes());
        }
        return file;
    }

    @PostMapping("/files/upload/abort")
    public Map<String, String> abortUpload(@Valid @RequestBody AbortUploadRequest body) {
        fileService.abortUpload(body.uploadId(), body.storageKey());
        return Map.of("message", "Upload aborted");
    }

    @PostMapping("/files/upload/refresh-urls")
    public Map<String, List<PresignedPartUrl>> refreshUploadUrls(@Valid @RequestBody RefreshUrlsRequest body) {
        return Map.of("presignedUrls",
                fileService.refreshUploadUrls(body.uploadId(), body.storageKey(), body.totalParts()));
    }

    @PostMapping("/files/upload/list-parts")
    public Map<String, List<UploadPartInput>> listUploadedParts(@Valid @RequestBody ListPartsRequest body) {
        return Map.of("parts", fileService.listUploadedParts(body.uploadId(), body.storageKey()));
    }

    @GetMapping("/files/download/{fileId}")
    public Map<String, String> getDownloadUrl(
            HttpServletRequest request,
            @PathVariable Long fileId) {
        downloadCounter.increment();
        return Map.of("url", fileService.getDownloadUrl(currentUserId(request), fileId));
    }

    private Long currentUserId(HttpServletRequest request) {
        return (Long) request.getAttribute(InternalAuthFilter.ATTR_USER_ID);
    }
}
