# Phase 6.2: Identity & Authentication UI

This phase focuses on securely identifying the user, storing their cryptographic tokens (JWTs), and rendering the sleek authentication screens.

## 1. Global State (`AuthContext`)
We use React's native Context API instead of Redux to keep the bundle size small.
- `AuthContext` will wrap the entire application.
- It will hold the `user` object and `isAuthenticated` boolean.
- On initialization, it will check `localStorage` for a valid JWT. If found, it automatically authenticates the user.

## 2. API Layer (`api/auth.js`)
We will create a clean abstraction over our Axios instance to handle:
- `login(email, password)`
- `register(username, email, password)`

## 3. The Screens (`pages/Login.jsx` & `pages/Signup.jsx`)
These screens will utilize our Premium Vanilla CSS Design System.
- We will use frosted glass panels (`.glass-panel`) for the forms.
- Input fields will have smooth focus transitions and validation feedback.
- We will integrate the Lucide React icon set for polished visuals.

## 4. Routing & Security (`react-router-dom`)
- Public Routes: Login and Signup. If a user is already authenticated and visits these, they are redirected to the Dashboard.
- Protected Routes: Dashboard. If a user is NOT authenticated and visits this, they are redirected to Login.
