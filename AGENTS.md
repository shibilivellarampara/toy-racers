# Repository Guidelines

## Project Structure & Module Organization

This repository is a browser-based toy racing game built with TypeScript and Vite. Application code lives in `src/`: `game/` contains race logic, physics, rendering, input, tracks, and audio; `net/` handles multiplayer protocol, lobby, QR codes, WebRTC, and relay; `ui/` contains screen and DOM helpers. The app entry point is `src/main.ts`, with shared styling in `src/style.css`. Static web assets belong in `public/`; icon source artwork and its generator are in `scripts/`. The root `index.html`, `vite.config.ts`, and `tsconfig.json` configure the app and build.

## Build, Test, and Development Commands

Run commands from the repository root:

- `npm install` installs dependencies from the lockfile.
- `npm run dev` starts the Vite development server with hot reload.
- `npm run build` runs the TypeScript compiler, then creates the production bundle in `dist/`.
- `npm run preview` serves the production bundle locally after building.

There is currently no automated test or lint script in `package.json`. For changes, run `npm run build` and manually exercise the affected game or multiplayer flow in the browser.

## Coding Style & Naming Conventions

Use TypeScript ES modules and follow the existing style: two-space indentation, semicolons, and single-quoted strings. Keep modules focused by feature and place new code under the matching `src/game`, `src/net`, or `src/ui` area. Use `camelCase` for variables and functions, `PascalCase` for types and classes, and descriptive kebab-case filenames (for example, `src/net/protocol.ts`). Keep dependencies and generated assets intentional; update the lockfile when package metadata changes.

## Testing Guidelines

No test framework or coverage threshold is configured. Validate changes with `npm run build`, then check relevant behavior in a browser, including multiplayer interactions when networking code changes. Include reproduction steps and browser details in bug reports.

## Commit & Pull Request Guidelines

Recent commits use short imperative subjects, often beginning with a verb (for example, “Add a fourth map” or “Fix railway gate positioning”). Follow that style and keep each commit focused. Pull requests should explain the player-visible change, list validation performed, link related issues when available, and include screenshots or a short recording for visual changes.

## Security & Configuration

Do not commit secrets, private relay credentials, or local environment files. Keep multiplayer signaling and connection configuration free of embedded credentials, and document any required local setup in the README.
