#!/usr/bin/env bash
# Build the browser demo into build/web. Needs em++ (Emscripten) and a
# configured build directory, which holds the generated version header.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
build="${1:-$root/build}"
out="${2:-$root/build/web}"

mkdir -p "$out"
cp "$root"/web/*.html "$root"/web/*.css "$root"/web/*.js "$out/"

em++ -std=c++23 -O3 -fwasm-exceptions \
  -I "$root/include" -I "$build/include" -I "$root/web" \
  "$root"/src/*.cpp "$root/web/bridge.cpp" \
  -o "$out/orderbook.mjs" \
  -sMODULARIZE -sEXPORT_ES6 -sINVOKE_RUN=0 \
  -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=1gb \
  -sEXPORTED_FUNCTIONS=_main,_session_reset,_order_limit,_order_market,_order_cancel,_flow_step,_book_state,_session_csv \
  -sEXPORTED_RUNTIME_METHODS=callMain,FS,ccall \
  -sENVIRONMENT=web,worker,node
echo "demo ready in $out"
