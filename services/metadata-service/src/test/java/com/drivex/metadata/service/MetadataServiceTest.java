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
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MetadataServiceTest {

    @Mock private FileMetadataRepository fileRepository;
    @Mock private FolderRepository folderRepository;
    @Mock private StringRedisTemplate redisTemplate;
    @Mock private ValueOperations<String, String> valueOps;
    @Mock private HashOperations<String, Object, Object> hashOps;
    @Mock private RabbitTemplate rabbitTemplate;

    private MetadataService metadataService;

    @BeforeEach
    void setUp() {
        lenient().when(redisTemplate.opsForValue()).thenReturn(valueOps);
        lenient().when(redisTemplate.opsForHash()).thenReturn(hashOps);
        metadataService = new MetadataService(
                fileRepository, folderRepository, redisTemplate, rabbitTemplate, new ObjectMapper());
    }

    @Test
    void createFileSavesInStagingStatus() {
        when(fileRepository.save(any(FileMetadata.class))).thenAnswer(inv -> {
            FileMetadata f = inv.getArgument(0);
            f.setId(10L);
            return f;
        });

        CreateFileRequest req = new CreateFileRequest(
                "report.pdf", 2048L, "application/pdf", "a".repeat(64), "user_1/uuid_report.pdf", null);
        FileMetadata created = metadataService.createFile(1L, req);

        assertThat(created.getId()).isEqualTo(10L);
        assertThat(created.getStatus()).isEqualTo(FileStatus.staging);
    }

    @Test
    void commitFileIncrementsStorageOnlyOnFirstUserReferenceAndInvalidatesCache() {
        FileMetadata committed = new FileMetadata();
        committed.setId(5L);
        committed.setUserId(1L);
        committed.setFolderId(3L);
        committed.setSizeBytes(4096L);
        committed.setStorageKey("user_1/hash_key");
        committed.setStatus(FileStatus.committed);

        when(fileRepository.markCommitted(5L, 1L)).thenReturn(1);
        when(fileRepository.findByIdAndUserId(5L, 1L)).thenReturn(Optional.of(committed));
        when(fileRepository.countByStorageKeyAndUserIdAndStatus("user_1/hash_key", 1L, FileStatus.committed))
                .thenReturn(1L);

        FileMetadata result = metadataService.commitFile(1L, 5L);

        assertThat(result.getStatus()).isEqualTo(FileStatus.committed);
        verify(redisTemplate).delete("user:1:folder:3:contents");
        verify(hashOps).increment("user:1:metadata", "storage_used", 4096L);
    }

    @Test
    void commitFileSkipsStorageIncrementWhenDuplicateReferenceAlreadyExists() {
        FileMetadata committed = new FileMetadata();
        committed.setId(6L);
        committed.setUserId(1L);
        committed.setSizeBytes(4096L);
        committed.setStorageKey("user_1/shared_key");
        committed.setStatus(FileStatus.committed);

        when(fileRepository.markCommitted(6L, 1L)).thenReturn(1);
        when(fileRepository.findByIdAndUserId(6L, 1L)).thenReturn(Optional.of(committed));
        when(fileRepository.countByStorageKeyAndUserIdAndStatus("user_1/shared_key", 1L, FileStatus.committed))
                .thenReturn(2L);

        metadataService.commitFile(1L, 6L);

        verify(hashOps, never()).increment(any(), any(), any(Long.class));
    }

    @Test
    void commitFileThrows404WhenAlreadyCommittedOrMissing() {
        when(fileRepository.markCommitted(99L, 1L)).thenReturn(0);

        assertThatThrownBy(() -> metadataService.commitFile(1L, 99L))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void deleteFolderPublishesOnlyUnreferencedKeysToRabbitMq() {
        Folder folder = new Folder();
        folder.setId(12L);
        folder.setUserId(1L);
        folder.setName("Docs");

        when(folderRepository.findFileStorageKeysInFolderTree(12L, 1L))
                .thenReturn(List.of("key-orphan", "key-shared"));
        when(folderRepository.findUserCommittedObjectsInFolderTree(12L, 1L))
                .thenReturn(List.of(new Object[]{"key-orphan", 1000L}, new Object[]{"key-shared", 2000L}));
        when(folderRepository.findByIdAndUserId(12L, 1L)).thenReturn(Optional.of(folder));
        when(fileRepository.findReferencedStorageKeys(anyList())).thenReturn(List.of("key-shared"));
        when(fileRepository.findUserReferencedStorageKeys(anyList(), eq(1L))).thenReturn(List.of("key-shared"));

        metadataService.deleteFolder(12L, 1L);

        ArgumentCaptor<FolderDeletedEvent> eventCaptor = ArgumentCaptor.forClass(FolderDeletedEvent.class);
        verify(rabbitTemplate).convertAndSend(
                eq(RabbitConfig.MAIN_EXCHANGE), eq("folder.deleted"), eventCaptor.capture());
        assertThat(eventCaptor.getValue().storageKeys()).containsExactly("key-orphan");
        verify(hashOps).increment("user:1:metadata", "storage_used", -1000L);
    }
}
