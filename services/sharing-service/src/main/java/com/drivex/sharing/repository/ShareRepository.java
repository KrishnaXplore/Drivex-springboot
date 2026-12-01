package com.drivex.sharing.repository;

import com.drivex.sharing.entity.Share;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface ShareRepository extends JpaRepository<Share, Long> {
    List<Share> findBySharedWithUserIdOrderByCreatedAtDesc(Long sharedWithUserId);
    List<Share> findByOwnerIdOrderByCreatedAtDesc(Long ownerId);
    Optional<Share> findByShareToken(String shareToken);
    Optional<Share> findByIdAndOwnerId(Long id, Long ownerId);
}
