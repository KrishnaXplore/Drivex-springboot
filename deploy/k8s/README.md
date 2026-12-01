# DriveX on Minikube — Lab Demo & Verification Guide

## 1. Deploy Everything on Minikube (One Command)
```bash
chmod +x deploy/k8s/deploy-minikube.sh
./deploy/k8s/deploy-minikube.sh
```
Verify all pods are `Running`:
```bash
kubectl get pods -n drivex
```

## 2. Rubric Verification Commands

Let `GW=$(minikube service api-gateway -n drivex --url)`:

1. **Security (Gateway JWT check):**
   ```bash
   # Rejected at gateway (401) without JWT:
   curl -i "$GW/api/metadata/storage"

   # Register & login via gateway:
   curl -s -X POST "$GW/api/auth/register" -H "Content-Type: application/json" \
     -d '{"email":"demo@drivex.io","password":"password123"}'
   TOKEN=$(curl -s -X POST "$GW/api/auth/login" -H "Content-Type: application/json" \
     -d '{"email":"demo@drivex.io","password":"password123"}' | jq -r .accessToken)

   # Allowed with JWT (200):
   curl -s "$GW/api/metadata/storage" -H "Authorization: Bearer $TOKEN"
   ```

2. **Database Isolation (1 DB per stateful service):**
   `auth-db` (`auth_db`), `metadata-db` (`metadata_db`), and `sharing-db` (`sharing_db`).

3. **Cross-Service Communication (Sync + Async):**
   - **Sync:** `file-service` and `sharing-service` call `metadata-service` via OpenFeign (`MetadataClient`).
   - **Async:** `file-service` (`file.uploaded`) and `metadata-service` (`folder.deleted`) publish to RabbitMQ (`storage.events`), consumed by `worker-service`.

4. **Resilience Demo (One Service Down While Others Answer):**
   ```bash
   # Scale down worker-service (or sharing-service / metadata-service)
   kubectl scale deployment worker-service --replicas=0 -n drivex

   # Auth, Metadata, and File Upload Init still respond normally:
   curl -s "$GW/api/metadata/storage" -H "Authorization: Bearer $TOKEN"

   # Scale down metadata-service and call file-service -> Resilience4j circuit breaker
   # returns clean 503 Service Unavailable fallback instead of crashing:
   kubectl scale deployment metadata-service --replicas=0 -n drivex
   curl -i "$GW/api/files/download/1" -H "Authorization: Bearer $TOKEN"
   # Meanwhile auth-service still answers:
   curl -s -X POST "$GW/api/auth/login" -H "Content-Type: application/json" \
     -d '{"email":"demo@drivex.io","password":"password123"}'
   ```
