package com.drivex.metadata.repository;

import com.drivex.metadata.entity.FileMetadata;
import com.drivex.metadata.entity.FileStatus;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface FileMetadataRepository extends JpaRepository<FileMetadata, Long> {

    Optional<FileMetadata> findFirstByContentHashAndStatus(String contentHash, FileStatus status);

    Optional<FileMetadata> findByIdAndUserIdAndStatus(Long id, Long userId, FileStatus status);

    Optional<FileMetadata> findByIdAndUserId(Long id, Long userId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE FileMetadata f SET f.status = com.drivex.metadata.entity.FileStatus.committed " +
           "WHERE f.id = :id AND f.userId = :userId AND f.status = com.drivex.metadata.entity.FileStatus.staging")
    int markCommitted(@Param("id") Long id, @Param("userId") Long userId);

    List<FileMetadata> findByUserIdAndFolderIdIsNullAndStatusOrderByCreatedAtDesc(
            Long userId, FileStatus status, Pageable pageable);

    List<FileMetadata> findByUserIdAndFolderIdAndStatusOrderByCreatedAtDesc(
            Long userId, Long folderId, FileStatus status, Pageable pageable);

    List<FileMetadata> findByUserIdAndNameContainingIgnoreCaseAndStatusOrderByCreatedAtDesc(
            Long userId, String query, FileStatus status, Pageable pageable);

    long countByStorageKeyAndUserIdAndStatus(String storageKey, Long userId, FileStatus status);

    @Query(value = "SELECT DISTINCT storage_key FROM files WHERE storage_key IN (:keys)", nativeQuery = true)
    List<String> findReferencedStorageKeys(@Param("keys") List<String> keys);

    @Query(value = "SELECT DISTINCT storage_key FROM files WHERE user_id = :userId AND status = 'committed' AND storage_key IN (:keys)",
            nativeQuery = true)
    List<String> findUserReferencedStorageKeys(@Param("keys") List<String> keys, @Param("userId") Long userId);

    @Query(value = "SELECT COALESCE(SUM(size_bytes), 0) FROM (" +
            "SELECT DISTINCT ON (storage_key) size_bytes FROM files " +
            "WHERE user_id = :userId AND status = 'committed' ORDER BY storage_key, id) t",
            nativeQuery = true)
    long computeStorageUsed(@Param("userId") Long userId);
}
