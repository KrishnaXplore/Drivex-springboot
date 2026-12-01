package com.drivex.file.storage;

import com.drivex.file.dto.FileDtos.PresignedPartUrl;
import com.drivex.file.dto.FileDtos.UploadPartInput;

import java.util.List;

public interface ObjectStorageService {

    String createMultipartUpload(String objectKey, String mimeType);

    List<PresignedPartUrl> generatePresignedPartUrls(String objectKey, String uploadId, int totalParts);

    void completeMultipartUpload(String objectKey, String uploadId, List<UploadPartInput> parts);

    void abortMultipartUpload(String objectKey, String uploadId);

    List<UploadPartInput> listUploadedParts(String objectKey, String uploadId);

    String generatePresignedDownloadUrl(String objectKey, String filename);
}
