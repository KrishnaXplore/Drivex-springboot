package com.drivex.file.service;

import com.drivex.file.client.MetadataClient;
import com.drivex.file.client.MetadataClientFallbackFactory;
import com.drivex.file.config.RabbitConfig;
import com.drivex.file.dto.FileDtos.CompleteUploadRequest;
import com.drivex.file.dto.FileDtos.FileUploadedEvent;
import com.drivex.file.dto.FileDtos.InitUploadRequest;
import com.drivex.file.dto.FileDtos.InitUploadResponse;
import com.drivex.file.dto.FileDtos.MetadataFileDto;
import com.drivex.file.dto.FileDtos.PresignedPartUrl;
import com.drivex.file.dto.FileDtos.UploadPartInput;
import com.drivex.file.exception.ApiException;
import com.drivex.file.storage.ObjectStorageService;
import feign.FeignException;
import feign.Request;
import feign.Response;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.http.HttpStatus;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class FileServiceTest {

    private static final String INTERNAL_KEY = "internal-key";

    @Mock private MetadataClient metadataClient;
    @Mock private ObjectStorageService storageService;
    @Mock private RabbitTemplate rabbitTemplate;

    private FileService fileService;

    @BeforeEach
    void setUp() {
        fileService = new FileService(metadataClient, storageService, rabbitTemplate, INTERNAL_KEY);
    }

    @Test
    void initUploadDeduplicatesWhenMatchingHashExists() {
        MetadataFileDto existing = new MetadataFileDto(
                1L, 2L, null, "old.pdf", 1024L, "application/pdf", "h".repeat(64),
                "user_2/existing_key", "committed", "2026-01-01T00:00:00Z");
        MetadataFileDto created = new MetadataFileDto(
                9L, 5L, 3L, "copy.pdf", 1024L, "application/pdf", "h".repeat(64),
                "user_2/existing_key", "staging", "2026-01-01T00:00:00Z");
        MetadataFileDto committed = new MetadataFileDto(
                9L, 5L, 3L, "copy.pdf", 1024L, "application/pdf", "h".repeat(64),
                "user_2/existing_key", "committed", "2026-01-01T00:00:00Z");

        when(metadataClient.getFileByHash("h".repeat(64), INTERNAL_KEY, 5L)).thenReturn(existing);
        when(metadataClient.createFile(any(), eq(INTERNAL_KEY), eq(5L))).thenReturn(created);
        when(metadataClient.commitFile(9L, INTERNAL_KEY, 5L)).thenReturn(committed);

        InitUploadResponse response = fileService.initUpload(
                5L, new InitUploadRequest("copy.pdf", 1024L, "application/pdf", "h".repeat(64), 3L, null));

        assertThat(response.deduplicated()).isTrue();
        assertThat(response.file().id()).isEqualTo(9L);
        verify(storageService, never()).createMultipartUpload(anyString(), anyString());
        verify(rabbitTemplate).convertAndSend(eq(RabbitConfig.MAIN_EXCHANGE), eq("file.uploaded"), any(FileUploadedEvent.class));
    }

    @Test
    void initUploadCreatesMultipartSessionAndStagingMetadataOnCacheMiss() {
        FeignException.NotFound notFound = new FeignException.NotFound(
                "Not Found",
                Request.create(Request.HttpMethod.GET, "/metadata/files/hash/abc", Map.of(), null, StandardCharsets.UTF_8, null),
                null,
                Map.of());
        when(metadataClient.getFileByHash("x".repeat(64), INTERNAL_KEY, 5L)).thenThrow(notFound);
        when(storageService.createMultipartUpload(anyString(), eq("video/mp4"))).thenReturn("upload-123");
        when(storageService.generatePresignedPartUrls(anyString(), eq("upload-123"), eq(2)))
                .thenReturn(List.of(new PresignedPartUrl(1, "https://minio/p1"), new PresignedPartUrl(2, "https://minio/p2")));
        when(metadataClient.createFile(any(), eq(INTERNAL_KEY), eq(5L))).thenReturn(
                new MetadataFileDto(15L, 5L, null, "clip.mp4", 10_000_000L, "video/mp4",
                        "x".repeat(64), "user_5/uuid_clip.mp4", "staging", "2026-01-01T00:00:00Z"));

        InitUploadResponse response = fileService.initUpload(
                5L, new InitUploadRequest("clip.mp4", 10_000_000L, "video/mp4", "x".repeat(64), null, 5_242_880L));

        assertThat(response.deduplicated()).isFalse();
        assertThat(response.fileId()).isEqualTo(15L);
        assertThat(response.uploadId()).isEqualTo("upload-123");
        assertThat(response.presignedUrls()).hasSize(2);
    }

    @Test
    void completeUploadMergesPartsCommitsMetadataAndPublishesEvent() {
        MetadataFileDto committed = new MetadataFileDto(
                15L, 5L, null, "clip.mp4", 11_000_000L, "video/mp4",
                "x".repeat(64), "user_5/uuid_clip.mp4", "committed", "2026-01-01T00:00:00Z");
        when(metadataClient.commitFile(15L, INTERNAL_KEY, 5L)).thenReturn(committed);

        CompleteUploadRequest req = new CompleteUploadRequest(
                15L, "upload-123", "user_5/uuid_clip.mp4", List.of(new UploadPartInput("etag1", 1)));

        MetadataFileDto result = fileService.completeUpload(5L, req);

        assertThat(result.status()).isEqualTo("committed");
        verify(storageService).completeMultipartUpload("user_5/uuid_clip.mp4", "upload-123", req.parts());
        verify(rabbitTemplate).convertAndSend(eq(RabbitConfig.MAIN_EXCHANGE), eq("file.uploaded"), any(FileUploadedEvent.class));
    }

    @Test
    void getDownloadUrlThrows404WhenMetadataMissing() {
        FeignException.NotFound notFound = (FeignException.NotFound) FeignException.errorStatus(
                "getFileById",
                Response.builder()
                        .status(404)
                        .reason("Not Found")
                        .request(Request.create(Request.HttpMethod.GET, "/metadata/files/99", Map.of(), null, StandardCharsets.UTF_8, null))
                        .build());
        when(metadataClient.getFileById(99L, INTERNAL_KEY, 5L)).thenThrow(notFound);

        assertThatThrownBy(() -> fileService.getDownloadUrl(5L, 99L))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void circuitBreakerFallbackReturns503WhenMetadataServiceDown() {
        MetadataClientFallbackFactory factory = new MetadataClientFallbackFactory();
        MetadataClient fallback = factory.create(new RuntimeException("Connection refused"));

        assertThatThrownBy(() -> fallback.getFileById(1L, INTERNAL_KEY, 5L))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).getStatus()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }
}
