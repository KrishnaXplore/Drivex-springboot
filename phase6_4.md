# Phase 6.4: The Drive Dashboard (The Interface)

This phase completes the frontend by providing a visual interface for users to navigate their cloud storage.

## 1. The Metadata API Layer
We will create `client/src/api/metadata.js` to communicate with the `metadata-service`.
- We need to fetch the file/folder hierarchy.
- We need to handle folder navigation (clicking a folder should fetch its contents).

## 2. Component: The File Grid
Instead of a boring list, we will build a sleek Grid layout using CSS Grid.
- **Folders:** Will be represented by distinct Folder icons, clickable to navigate deeper.
- **Files:** Will show the file name, an icon based on its MIME type, and its size formatted into human-readable bytes (KB/MB/GB).
- **Hover Effects:** We will use our `hover-lift` Vanilla CSS token to make the grid items feel tactile and interactive.

## 3. Component: Breadcrumbs
As users navigate deep into nested folders (e.g., `Root > Work > Projects`), they need a way to navigate back up. We will implement a breadcrumb navigation bar at the top of the dashboard.

## 4. Integration
We will tie the Uploader Engine (from Phase 6.3) and the File Grid together in `Dashboard.jsx`. After a successful upload, the dashboard will automatically re-fetch the metadata to instantly display the new file.
