export PATH := env('HOME') / ".blood/bin:" + env('PATH')

# List recipes
default:
    @just --list

# Build the binary to build/itsmine
build:
    blood build app -o build/itsmine

# Build and run
run *args: build
    ./build/itsmine {{ args }}

# Typecheck
check:
    blood check

# Run all tests
test:
    blood test app packages/*

# Lint
lint:
    blood lint

# Build the web UI and embed it into packages/web/embedded_html.blood
web:
    cd web && bun install && bun run build
    bun tools/embed_web.ts

# Embed the existing web/dist/index.html without rebuilding it
web-embed:
    bun tools/embed_web.ts

# Check, test and lint
ci: check test lint

# Start with Docker
up:
    docker compose up -d --build

# Follow the Docker logs
logs:
    docker compose logs -f itsmine

# Stop Docker
down:
    docker compose down
