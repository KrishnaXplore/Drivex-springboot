package com.drivex.worker.listener;

import com.drivex.worker.config.RabbitConfig;
import com.drivex.worker.service.StorageCleanupService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.amqp.support.AmqpHeaders;
import org.springframework.messaging.handler.annotation.Header;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

@Component
public class StorageEventListener {

    private static final Logger log = LoggerFactory.getLogger(StorageEventListener.class);

    private final StorageCleanupService storageCleanupService;

    public StorageEventListener(StorageCleanupService storageCleanupService) {
        this.storageCleanupService = storageCleanupService;
    }

    @RabbitListener(queues = RabbitConfig.MAIN_QUEUE)
    @SuppressWarnings("unchecked")
    public void handleStorageEvent(
            Map<String, Object> eventData,
            @Header(AmqpHeaders.RECEIVED_ROUTING_KEY) String routingKey) {
        try {
            if ("folder.deleted".equals(routingKey)) {
                Object folderId = eventData.get("folderId");
                List<String> storageKeys = (List<String>) eventData.get("storageKeys");
                if (storageKeys != null && !storageKeys.isEmpty()) {
                    storageCleanupService.deleteObjects(storageKeys);
                    log.info("Deleted {} objects for folder {}", storageKeys.size(), folderId);
                }
                return;
            }

            Object fileId = eventData.get("fileId");
            String mimeType = eventData.get("mimeType") != null ? eventData.get("mimeType").toString() : null;
            String objectKey = eventData.get("objectKey") != null ? eventData.get("objectKey").toString() : null;

            log.info("Processing event: {} for fileId={}", routingKey, fileId);
            if (mimeType != null && mimeType.startsWith("image/")) {
                log.info("Image detected. Thumbnail pipeline triggered for objectKey={} fileId={}", objectKey, fileId);
            }
        } catch (Exception ex) {
            log.error("Processing error encountered. Sending message to DLQ: {}", ex.getMessage());
            throw new AmqpRejectAndDontRequeueException(ex);
        }
    }
}
