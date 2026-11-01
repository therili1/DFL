#!/usr/bin/env bash
set -euo pipefail

# ==========================================
# Dream Future Launcher - Build Script
# ==========================================
# This script sets up PATH and builds the project.
# Make sure Node.js and Rust are installed before running.
# ==========================================

PROJECT_DIR="$(cd "$(dirname "$0")" && pwd)"

# ==========================================
# Step 1: Configure PATH for Node.js and Rust
# ==========================================
# Node.js is installed via VS Code's embedded NVM
NODE_PATH="/home/trk/.var/app/com.visualstudio.code/config/nvm/versions/node/v20.20.2/bin"
# Rust/Cargo via rustup
CARGO_PATH="/home/trk/.cargo/bin"

# Verify directories exist
if [ ! -d "$NODE_PATH" ]; then
    echo "❌ Error: Node.js not found at $NODE_PATH"
    echo "Please install Node.js or update the NODE_PATH in build.sh"
    exit 1
fi

if [ ! -d "$CARGO_PATH" ]; then
    echo "❌ Error: Cargo not found at $CARGO_PATH"
    echo "Please install Rust via: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
    exit 1
fi

# Export PATH
export PATH="$NODE_PATH:$CARGO_PATH:$PATH"

echo "✅ PATH configured:"
echo "   Node.js: $(node --version)"
echo "   Cargo: $(cargo --version)"

# ==========================================
# Step 2: Install npm dependencies
# ==========================================
echo ""
echo "=== Installing npm dependencies ==="
npm install
echo "✅ npm install complete"

# ==========================================
# Step 3: Build frontend (TypeScript + Vite)
# ==========================================
echo ""
echo "=== Building frontend ==="
npm run build
echo "✅ Frontend build complete"

# ==========================================
# Step 4: Tauri build (Rust backend)
# ==========================================
echo ""
echo "=== Building Tauri (Rust backend) ==="
echo "This may take a while on first run (compiling Rust crates)..."
npm run tauri build
echo "✅ Tauri build complete"

echo ""
echo "========================================"
echo "✅ Build completed successfully!"
echo "========================================"
echo "Frontend dist: $PROJECT_DIR/dist/"
echo "Rust binary: $PROJECT_DIR/src-tauri/target/release/dream_future_launcher"
echo "Bundle: $PROJECT_DIR/src-tauri/target/release/bundle/"
