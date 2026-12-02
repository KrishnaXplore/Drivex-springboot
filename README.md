# DriveX — Cloud Storage Microservices Platform

DriveX is a distributed cloud file storage platform built with **Spring Boot 3.3.5 (Java 21)** microservices, **Spring Cloud** (Eureka Service Discovery, API Gateway, OpenFeign, Resilience4j), **PostgreSQL**, **Redis**, **RabbitMQ**, **S3 / MinIO**, and a **React + Vite** frontend.

---

## Architecture Overview

```
React Client (Vite / Nginx)
         │  /api/*
         ▼
  API Gateway (:8000) ◄──► Eureka Server (:8761)
    ├── /api/auth/**     ──► auth-service (:8080)     ──► auth_db (PostgreSQL)
    ├── /api/metadata/** ──► metadata-service (:8081) ──► metadata_db (PostgreSQL) + Redis (:6379)
    ├── /api/files/**    ──► file-service (:8082)     ──► S3 / MinIO + OpenFeign ─► metadata-service
    └── /api/sharing/**  ──► sharing-service (:8084)  ──► sharing_db (PostgreSQL) + OpenFeign ─► metadata-service

Async Events (RabbitMQ :5672):
  file-service / metadata-service ──► storage.events ──► worker-service (:8083) (+ Dead Letter Queue)
```

---

## Microservices & Port Mapping

| Service | Port | Database / Store | Responsibilities |
| :--- | :---: | :--- | :--- |
| **eureka-server** | `8761` | — | Spring Cloud Netflix Eureka service registry |
| **api-gateway** | `8000` | — | Central routing, CORS, and global JWT authentication (`JwtAuthGlobalFilter`) |
| **auth-service** | `8080` | `auth_db` (PostgreSQL) | Registration, login, JWT access & refresh token lifecycle |
| **metadata-service** | `8081` | `metadata_db` (PostgreSQL) + Redis | Folder hierarchy, file metadata, search, storage quota tracking |
| **file-service** | `8082` | MinIO / AWS S3 | Presigned multipart uploads, download URLs, OpenFeign calls to `metadata-service` with Resilience4j circuit breakers |
| **worker-service** | `8083` | RabbitMQ (`storage.events`) | Async event consumer for cleanup, post-upload processing, and Dead Letter Queue handling |
| **sharing-service** | `8084` | `sharing_db` (PostgreSQL) | Public share links (`shareToken`), user-to-user shares, permissions (`VIEW` / `EDIT`), expiry, revocation |

Each stateful service owns its own isolated PostgreSQL database (`auth_db`, `metadata_db`, `sharing_db`).

---

## Key Features

* **Database-per-Service Isolation:** Separate PostgreSQL instances and schemas (`auth_db`, `metadata_db`, `sharing_db`).
* **Service Discovery & Routing:** All services register with `eureka-server`; `api-gateway` routes `/api/auth/**`, `/api/metadata/**`, `/api/files/**`, and `/api/sharing/**` via `lb://<service-name>`.
* **Resilient Sync & Async Communication:**
  * **Synchronous:** `file-service` and `sharing-service` call `metadata-service` via OpenFeign (`MetadataClient`) protected by Resilience4j circuit breakers.
  * **Asynchronous:** `file-service` and `metadata-service` publish domain events to RabbitMQ (`storage.events`), consumed by `worker-service`.
* **File Sharing UI & API:** Generate public share links (`/?shareToken=...`), share directly by user ID, configure `VIEW` / `EDIT` permissions and expiry windows, inspect **Shared with me** and **My shares**, resolve tokens, and revoke access.
* **JUnit 5 Unit Tests:** Unit test suites across `api-gateway`, `auth-service`, `metadata-service`, `file-service`, `worker-service`, and `sharing-service`.

---

## Running Locally

### Option 1: Minikube (Kubernetes + MinIO)

Deploy all infrastructure and microservices into the `drivex` namespace:

```bash
chmod +x deploy/k8s/deploy-minikube.sh
./deploy/k8s/deploy-minikube.sh
```

Check pod and deployment status:

```bash
kubectl get pods -n drivex
kubectl get deployments -n drivex
```

Forward local ports for the frontend and Eureka UI:

```bash
kubectl port-forward svc/api-gateway 8000:8000 -n drivex
kubectl port-forward svc/minio 9000:9000 -n drivex
kubectl port-forward svc/eureka-server 8761:8761 -n drivex
```

Start the React frontend (`http://localhost:5173`):

```bash
cd client
npm install
npm run dev
```

#### Fault Tolerance / Scaling Demo (Minikube)

Scale down any individual service without bringing down the rest of the cluster:

```bash
# Scale a service down to 0
kubectl scale deployment metadata-service --replicas=0 -n drivex

# Scale it back up
kubectl scale deployment metadata-service --replicas=1 -n drivex
```

---

### Option 2: Docker Compose (AWS S3 / Cloud VM)

Ensure `.env` is configured with database, JWT, internal API key, RabbitMQ, and S3 variables, then launch all services:

```bash
docker compose up -d --build
```

Build the React production bundle (served by Nginx on port `80` proxying `/api/` to `127.0.0.1:8000`):

```bash
cd client
npm install
npm run build
```

---

## Build & Test

### Backend (Maven Multi-Module + JUnit 5)

```bash
mvn -B -f services/pom.xml test
```

### Frontend (Oxlint + Vite)

```bash
npm --prefix client run lint
npm --prefix client run build
```

---

## Project Structure

```
DriveX/
├── client/                  # React 19 + Vite frontend (Auth, Dashboard, Sharing UI)
├── deploy/k8s/              # Kubernetes / Minikube manifests and deploy script
├── init-scripts/            # PostgreSQL schema initialization scripts
├── monitoring/              # Prometheus & Grafana configuration
├── services/                # Maven multi-module Spring Boot 3.3.5 microservices
│   ├── eureka-server/
│   ├── api-gateway/
│   ├── auth-service/
│   ├── metadata-service/
│   ├── file-service/
│   ├── worker-service/
│   └── sharing-service/
└── docker-compose.yml       # Full Docker Compose stack
```
