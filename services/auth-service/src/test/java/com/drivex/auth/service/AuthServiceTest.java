package com.drivex.auth.service;

import com.drivex.auth.dto.AuthDtos.AccessTokenResponse;
import com.drivex.auth.dto.AuthDtos.TokenResponse;
import com.drivex.auth.dto.AuthDtos.UserResponse;
import com.drivex.auth.dto.AuthDtos.VerifyResponse;
import com.drivex.auth.entity.User;
import com.drivex.auth.exception.ApiException;
import com.drivex.auth.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.OffsetDateTime;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AuthServiceTest {

    @Mock
    private UserRepository userRepository;

    private PasswordEncoder passwordEncoder;
    private AuthService authService;

    @BeforeEach
    void setUp() {
        passwordEncoder = new BCryptPasswordEncoder(4);
        authService = new AuthService(
                userRepository,
                passwordEncoder,
                "unit_test_access_secret_key_0123456789",
                "unit_test_refresh_secret_key_0123456789"
        );
    }

    @Test
    void registerUserHashesPasswordAndReturnsDto() {
        when(userRepository.save(any(User.class))).thenAnswer(inv -> {
            User u = inv.getArgument(0);
            u.setId(1L);
            u.setCreatedAt(OffsetDateTime.now());
            return u;
        });

        UserResponse response = authService.registerUser("alice@drivex.io", "secret123");

        assertThat(response.id()).isEqualTo(1L);
        assertThat(response.email()).isEqualTo("alice@drivex.io");
        assertThat(response.createdAt()).isNotNull();
    }

    @Test
    void loginUserIssuesValidAccessAndRefreshTokens() {
        User user = new User();
        user.setId(7L);
        user.setEmail("bob@drivex.io");
        user.setPasswordHash(passwordEncoder.encode("password123"));
        when(userRepository.findByEmail("bob@drivex.io")).thenReturn(Optional.of(user));

        TokenResponse tokens = authService.loginUser("bob@drivex.io", "password123");

        VerifyResponse verified = authService.verifyUserToken(tokens.accessToken());
        assertThat(verified.userId()).isEqualTo(7L);
        assertThat(verified.email()).isEqualTo("bob@drivex.io");

        AccessTokenResponse refreshed = authService.refreshUserToken(tokens.refreshToken());
        assertThat(authService.verifyUserToken(refreshed.accessToken()).userId()).isEqualTo(7L);
    }

    @Test
    void loginUserRejectsWrongPasswordWith401() {
        User user = new User();
        user.setId(7L);
        user.setEmail("bob@drivex.io");
        user.setPasswordHash(passwordEncoder.encode("password123"));
        when(userRepository.findByEmail("bob@drivex.io")).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> authService.loginUser("bob@drivex.io", "wrongpass"))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
    }

    @Test
    void refreshRejectsInvalidTokenWith403() {
        assertThatThrownBy(() -> authService.refreshUserToken("not-a-jwt"))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }
}
