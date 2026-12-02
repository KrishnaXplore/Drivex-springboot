#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
K8S_DIR="$ROOT_DIR/deploy/k8s"

if ! minikube status >/dev/null 2>&1; then
  echo "Starting Minikube..."
  minikube start --cpus=4 --memory=6144
fi

echo "Pointing Docker CLI to Minikube daemon..."
eval "$(minikube docker-env)"

SERVICES=(
  eureka-server
  api-gateway
  auth-service
  metadata-service
  file-service
  sharing-service
  worker-service
)

for svc in "${SERVICES[@]}"; do
  echo "Building drivex/${svc}:latest ..."
  PREBUILT_JAR="$(ls "$ROOT_DIR/services/${svc}/target/${svc}-"*.jar 2>/dev/null | grep -v '\.original$' | head -n 1 || true)"
  if [[ -n "$PREBUILT_JAR" ]]; then
    TMP_CTX="$(mktemp -d)"
    cp "$PREBUILT_JAR" "$TMP_CTX/app.jar"
    cp "$K8S_DIR/Dockerfile.runtime" "$TMP_CTX/Dockerfile"
    docker build -t "drivex/${svc}:latest" "$TMP_CTX"
    rm -rf "$TMP_CTX"
  else
    docker build -t "drivex/${svc}:latest" "$ROOT_DIR/services/${svc}"
  fi
done

echo "Applying Kubernetes manifests..."
kubectl apply -f "$K8S_DIR/00-namespace-config.yaml"
kubectl apply -f "$K8S_DIR/01-infra.yaml"

echo "Waiting for databases, Redis, RabbitMQ, and MinIO..."
kubectl rollout status deployment/auth-db -n drivex --timeout=180s
kubectl rollout status deployment/metadata-db -n drivex --timeout=180s
kubectl rollout status deployment/sharing-db -n drivex --timeout=180s
kubectl rollout status deployment/cache-layer -n drivex --timeout=120s
kubectl rollout status deployment/message-broker -n drivex --timeout=180s
kubectl rollout status deployment/minio -n drivex --timeout=120s

kubectl apply -f "$K8S_DIR/02-eureka.yaml"
kubectl rollout status deployment/eureka-server -n drivex --timeout=180s

kubectl apply -f "$K8S_DIR/03-services.yaml"
kubectl apply -f "$K8S_DIR/04-gateway.yaml"

for svc in "${SERVICES[@]}"; do
  kubectl rollout status "deployment/${svc}" -n drivex --timeout=240s
done

echo ""
echo "DriveX is running on Minikube!"
echo "Gateway URL: $(minikube service api-gateway -n drivex --url)"
echo "Check pods:  kubectl get pods -n drivex"
