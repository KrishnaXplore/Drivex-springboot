package com.drivex.sharing.service;

import com.drivex.sharing.client.MetadataClient;
import com.drivex.sharing.dto.SharingDtos.CreateShareRequest;
import com.drivex.sharing.entity.Share;
import com.drivex.sharing.exception.ApiException;
import com.drivex.sharing.repository.ShareRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SharingServiceTest {

    @Mock private ShareRepository shareRepository;
    @Mock private MetadataClient metadataClient;

    private SharingService sharingService;

    @BeforeEach
    void setUp() {
        sharingService = new SharingService(shareRepository, metadataClient, "internal-key");
    }

    @Test
    void createPublicLinkGeneratesShareTokenAfterVerifyingOwnership() {
        when(metadataClient.getFileById(10L, "internal-key", 1L)).thenReturn(Map.of("id", 10L));
        when(shareRepository.save(any(Share.class))).thenAnswer(inv -> inv.getArgument(0));

        Share share = sharingService.createShare(
                1L, new CreateShareRequest("file", 10L, null, "VIEW", null));

        assertThat(share.getShareToken()).isNotBlank();
        assertThat(share.getPermission()).isEqualTo("VIEW");
    }

    @Test
    void resolvePublicLinkThrows410WhenExpired() {
        Share expired = new Share();
        expired.setShareToken("tok123");
        expired.setExpiresAt(OffsetDateTime.now().minusMinutes(5));
        when(shareRepository.findByShareToken("tok123")).thenReturn(Optional.of(expired));

        assertThatThrownBy(() -> sharingService.resolvePublicLink("tok123"))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).getStatus()).isEqualTo(HttpStatus.GONE));
    }
}
