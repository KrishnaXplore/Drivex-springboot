# Phase 6.1: Foundation & Design System (React + Vite)

This phase establishes the bedrock of our frontend application. It connects our UI to the Turborepo monorepo and lays down a Premium Design System.

## 1. Scaffolding (`client/`)
We use **Vite** (with React) because of its extreme performance via native ES modules. We place it in the `client/` directory and configure it as part of our pnpm workspace.

## 2. Monorepo Integration
- **`pnpm-workspace.yaml`**: Added `client/` so pnpm manages its dependencies.
- **`turbo.json`**: Added `"build"` and `"dev"` tasks for the frontend so that Turborepo can cache the frontend build alongside the backend images.

## 3. The API Client
We use **Axios** to communicate with our `api-gateway` (running on `http://localhost:8000`). We will configure an Axios instance to automatically inject our JWT (from localStorage) into every request's `Authorization` header.

## 4. Design System (Premium Vanilla CSS)
We are using strict CSS tokens to achieve an iCloud/Google Drive aesthetic.
- **Tokens:** HSL color variables for easy theming (Dark Mode).
- **Glassmorphism:** `backdrop-filter: blur(12px)` for premium modal and sidebar effects.
- **Animations:** Subtle transitions on hover and route changes.
