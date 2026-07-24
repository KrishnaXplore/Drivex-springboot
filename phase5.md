# Phase 5: The API Gateway (The Front Door)

This is the final architectural piece. The API Gateway will act as the single entry point for all frontend traffic (React/Web/Mobile). It solves three major problems:
1. **Routing:** Instead of the frontend remembering port 8080, 8081, and 8082, they just talk to Port `8000`. 
2. **Global Edge Security:** The Gateway verifies the JWT cryptographically *before* the request even reaches our internal microservices.
3. **Network Isolation:** We will remove the public ports from our microservices. They will become invisible to the internet, only accessible by the Gateway.

## Proposed Changes

### 1. Scaffold API Gateway
#### [NEW] [api-gateway/package.json](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/api-gateway/package.json)
- Install `express`, `http-proxy-middleware`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`, `winston`, and `dotenv`.

### 2. Global Authentication (Edge Security)
#### [NEW] [api-gateway/middlewares/auth.middleware.js](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/api-gateway/middlewares/auth.middleware.js)
- A middleware that extracts the `Authorization: Bearer <token>` header.
- Verifies the JWT using our `JWT_SECRET`.
- If invalid, it blocks the request immediately. If valid, it allows the request to proceed to the proxy router.

### 3. The Reverse Proxy Router
#### [NEW] [api-gateway/server.js](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/api-gateway/server.js)
- **Rate Limiting**: Enforce a strict rate limit (e.g., 100 requests per 15 minutes) to prevent DDoS attacks.
- **Route `/api/auth/*`** -> Proxies to `auth-service:8080` (Bypasses JWT check so users can login).
- **Route `/api/metadata/*`** -> Verifies JWT -> Proxies to `metadata-service:8081`. 
- **Route `/api/files/*`** -> Verifies JWT -> Proxies to `file-service:8082`.
- *Header Injection:* For protected routes, the proxy will automatically inject `X-User-Id: <id>` and `X-Api-Key: <secret>` into the HTTP headers so the internal services know they can trust the request.

### 4. Infrastructure Lockdown
#### [MODIFY] [docker-compose.yml](file:///Users/kapalekrishnashivaji/Documents/MyProjects_resume/DriveX/docker-compose.yml)
- Add the `api-gateway` service running on port `8000`.
- **CRITICAL SECURITY UPDATE**: Remove the `ports` mappings from `auth-service`, `metadata-service`, and `file-service`. This traps them safely inside the Docker network.

## Open Questions

> [!NOTE]
> **Proxy Library Choice**
> I plan to use `http-proxy-middleware` for the Gateway routing. It is the industry standard for Express-based API gateways. Is that fine with you?

## Verification Plan
1. Start the API Gateway.
2. Send a login request to `http://localhost:8000/api/auth/login`.
3. Use the received JWT to send a request to `http://localhost:8000/api/metadata/folders/root/files`.
4. Verify that attempting to hit the microservices directly on `8080` or `8081` is blocked/refused by Docker.
