package com.drivex.worker.listener;

import com.drivex.worker.service.StorageCleanupService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

@ExtendWith(MockitoExtension.class)
class StorageEventListenerTest {

    @Mock
    private StorageCleanupService storageCleanupService;

    @Test
    void folderDeletedDelegatesOrphanKeysToCleanupService() {
        StorageEventListener listener = new StorageEventListener(storageCleanupService);

        listener.handleStorageEvent(
                Map.of("folderId", 42, "storageKeys", List.of("k1", "k2")),
                "folder.deleted");

        verify(storageCleanupService).deleteObjects(List.of("k1", "k2"));
    }

    @Test
    void fileUploadedProcessesWithoutDeletingObjects() {
        StorageEventListener listener = new StorageEventListener(storageCleanupService);

        listener.handleStorageEvent(
                Map.of("fileId", 7, "mimeType", "image/png", "objectKey", "user_1/pic.png"),
                "file.uploaded");

        verifyNoInteractions(storageCleanupService);
    }

    @Test
    void processingErrorRejectsWithoutRequeueForDlqRouting() {
        StorageEventListener listener = new StorageEventListener(storageCleanupService);
        doThrow(new RuntimeException("S3 unavailable"))
                .when(storageCleanupService).deleteObjects(List.of("k1"));

        assertThatThrownBy(() -> listener.handleStorageEvent(
                Map.of("folderId", 1, "storageKeys", List.of("k1")),
                "folder.deleted"))
                .isInstanceOf(AmqpRejectAndDontRequeueException.class);
    }
}
