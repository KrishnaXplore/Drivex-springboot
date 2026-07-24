# Auth Service

The **Auth Service** is a dedicated microservice responsible for handling user authentication, registration, and session management within the DriveX platform. 

By isolating authentication into its own service, the rest of the microservices do not need to manage user passwords or cryptographically sign tokens, adhering to the Single Responsibility Principle.

## Tech Stack
- **Runtime**: Node.js
- **Framework**: Express.js
- **Database**: PostgreSQL 15 (Independent container: `auth-db`)
- **Authentication**: JWT (JSON Web Tokens) & Bcrypt

## Key Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/auth/register` | Registers a new user, hashes the password via `bcrypt`, and stores it in Postgres. |
| `POST` | `/auth/login` | Validates credentials and returns a short-lived Access Token and a long-lived Refresh Token. |
| `POST` | `/auth/refresh` | Exchanges a valid Refresh Token for a new Access Token. |
| `GET`  | `/auth/verify`  | Validates an Access Token and returns the token payload. (Used internally by API Gateway). |

## Architectural Highlights

- **Stateless Authentication**: Uses JWTs so the service does not need to store active sessions in memory, allowing infinite horizontal scaling.
- **Zod Validation**: Intercepts invalid payloads (like malformed emails or short passwords) at the middleware layer before they reach the controller.
- **Enterprise Security**: Secured via Helmet (HTTP headers), CORS, and Express Rate Limiter (to prevent DDoS/Brute Force password attacks).
- **Graceful Shutdowns**: Intercepts `SIGTERM` signals to close the database connection pool securely.
