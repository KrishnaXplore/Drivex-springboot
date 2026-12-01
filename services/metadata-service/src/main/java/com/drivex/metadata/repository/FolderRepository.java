package com.drivex.metadata.repository;

import com.drivex.metadata.entity.Folder;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface FolderRepository extends JpaRepository<Folder, Long> {

    Optional<Folder> findByIdAndUserId(Long id, Long userId);

    List<Folder> findByUserIdAndParentIdIsNullOrderByNameAsc(Long userId);

    List<Folder> findByUserIdAndParentIdOrderByNameAsc(Long userId, Long parentId);

    @Query(value = """
            WITH RECURSIVE folder_tree AS (
                SELECT id, 1 AS depth FROM folders WHERE id = :folderId AND user_id = :userId
                UNION ALL
                SELECT f.id, ft.depth + 1 FROM folders f
                  JOIN folder_tree ft ON f.parent_id = ft.id
                  WHERE ft.depth < 100
            )
            SELECT storage_key FROM files WHERE folder_id IN (SELECT id FROM folder_tree)
            """, nativeQuery = true)
    List<String> findFileStorageKeysInFolderTree(@Param("folderId") Long folderId, @Param("userId") Long userId);

    @Query(value = """
            WITH RECURSIVE folder_tree AS (
                SELECT id, 1 AS depth FROM folders WHERE id = :folderId AND user_id = :userId
                UNION ALL
                SELECT f.id, ft.depth + 1 FROM folders f
                  JOIN folder_tree ft ON f.parent_id = ft.id
                  WHERE ft.depth < 100
            )
            SELECT DISTINCT ON (storage_key) storage_key, size_bytes
            FROM files
            WHERE user_id = :userId AND status = 'committed' AND folder_id IN (SELECT id FROM folder_tree)
            ORDER BY storage_key, id
            """, nativeQuery = true)
    List<Object[]> findUserCommittedObjectsInFolderTree(@Param("folderId") Long folderId, @Param("userId") Long userId);
}
