package com.drivex.worker.service;

import java.util.List;

public interface StorageCleanupService {
    void deleteObjects(List<String> storageKeys);
}
