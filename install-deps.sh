#!/usr/bin/env bash
set -euo pipefail

NODE_VERSION="v20.19.0"
NODE_DIST="node-${NODE_VERSION}-linux-x64"
NODE_TARBALL="${NODE_DIST}.tar.xz"
INSTALL_DIR="$HOME/.local/share/nodejs"

echo "[1/4] Завантажуємо Node.js ${NODE_VERSION}..."
mkdir -p "$INSTALL_DIR"
cd /tmp
if [ ! -f "${NODE_TARBALL}" ]; then
  curl -fsSL -O "https://nodejs.org/dist/${NODE_VERSION}/${NODE_TARBALL}"
fi
tar -xJf "${NODE_TARBALL}" -C "$INSTALL_DIR" --strip-components=1
echo "Node.js встановлено в $INSTALL_DIR"

export PATH="$INSTALL_DIR/bin:$PATH"
echo "Node.js: $(node --version)"
echo "npm: $(npm --version)"

echo "[2/4] Перевіряємо Rust..."
if ! command -v cargo &> /dev/null; then
  echo "Rust не знайдено. Встановлюємо rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  source "$HOME/.cargo/env"
else
  echo "Rust вже встановлено: $(cargo --version)"
fi
export PATH="$HOME/.cargo/bin:$PATH"
echo "Cargo: $(cargo --version)"

echo ""
echo "✅ Всі залежності встановлено."
echo "Тепер запустіть: ./build.sh"
echo "(Переконайтеся, що PATH містить $INSTALL_DIR/bin і $HOME/.cargo/bin)"
