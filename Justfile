# List recipes
default:
    @just --list

# Install dependencies
install:
    pnpm install

# Run the live WebGPU dev server (http://localhost:5173)
dev:
    pnpm dev

# Run the Vitest unit + WGSL hygiene test suite
test:
    pnpm test

# Run tests in watch mode
test-watch:
    pnpm test:watch

# Type-check with TypeScript
typecheck:
    pnpm typecheck

# Type-check and build production bundle to dist/
build:
    pnpm typecheck && pnpm build

# Preview the production bundle locally
preview:
    pnpm preview

# Regenerate the temporary refactor-equivalence baseline (run on the pre-refactor code only)
equiv-baseline:
    pnpm vitest run -u tests/equivalence.test.ts
