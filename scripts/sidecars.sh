#!/usr/bin/env bash
# PROJECT C.U.R.E. — One-Command Local Sidecar Runtime Orchestrator
# Supports Docker Compose and native Conda/Mamba workstation runtimes.
#
# Usage:
#   ./scripts/sidecars.sh up              # Start core Docker sidecars (OpenSlide :8001, Vina :8003, AnnData :8004)
#   ./scripts/sidecars.sh up --all        # Start all 5 Docker sidecars including CellGemma (:8000) & DL Seg (:8002)
#   ./scripts/sidecars.sh down            # Stop all Docker sidecars
#   ./scripts/sidecars.sh conda-setup     # Create/update the `cure-sidecars` Conda/Mamba environment
#   ./scripts/sidecars.sh conda-up        # Launch local Python sidecars natively from `cure-sidecars`
#   ./scripts/sidecars.sh status          # Probe live health of all 5 local sidecars (127.0.0.1:8000-8004)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.sidecars.yml"
CONDA_FILE="${ROOT_DIR}/environment.sidecars.yml"
CONDA_ENV_NAME="${CURE_CONDA_ENV:-cure-sidecars}"

probe_endpoint() {
  local name="$1"
  local url="$2"
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS --max-time 2 "${url}" >/dev/null 2>&1; then
      printf "  [ONLINE ] %-26s %s\n" "${name}" "${url}"
      return 0
    fi
  fi
  printf "  [OFFLINE] %-26s %s\n" "${name}" "${url}"
  return 1
}

cmd_status() {
  echo "PROJECT C.U.R.E. Local Sidecar Health (127.0.0.1):"
  probe_endpoint "CellGemma (:8000)" "http://127.0.0.1:8000/health" || true
  probe_endpoint "OpenSlide WSI (:8001)" "http://127.0.0.1:8001/wsi/health" || true
  probe_endpoint "DL Nuclear Seg (:8002)" "http://127.0.0.1:8002/health" || true
  probe_endpoint "AutoDock Vina (:8003)" "http://127.0.0.1:8003/vina/health" || true
  probe_endpoint "AnnData Bridge (:8004)" "http://127.0.0.1:8004/anndata/health" || true
}

cmd_docker_up() {
  local mode="${1:-core}"
  if ! command -v docker >/dev/null 2>&1; then
    echo "Error: Docker is not installed or not in PATH. Use './scripts/sidecars.sh conda-setup' for native Conda." >&2
    exit 1
  fi
  if [[ "${mode}" == "--all" || "${mode}" == "--gpu" ]]; then
    echo "Starting all 5 PROJECT C.U.R.E. sidecars (core + GPU/ML profile)..."
    docker compose -f "${COMPOSE_FILE}" --profile gpu up -d --build
  else
    echo "Starting core PROJECT C.U.R.E. sidecars (OpenSlide :8001, Vina :8003, AnnData :8004)..."
    docker compose -f "${COMPOSE_FILE}" up -d --build
  fi
  sleep 2
  cmd_status
}

cmd_docker_down() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Error: Docker is not installed or not in PATH." >&2
    exit 1
  fi
  docker compose -f "${COMPOSE_FILE}" --profile gpu down
}

resolve_conda_bin() {
  if command -v mamba >/dev/null 2>&1; then
    echo "mamba"
  elif command -v conda >/dev/null 2>&1; then
    echo "conda"
  else
    echo ""
  fi
}

cmd_conda_setup() {
  local extra="${1:-}"
  local bin
  bin="$(resolve_conda_bin)"
  if [[ -z "${bin}" ]]; then
    echo "Error: Neither 'mamba' nor 'conda' was found in PATH." >&2
    exit 1
  fi
  if "${bin}" env list | awk '{print $1}' | grep -qx "${CONDA_ENV_NAME}"; then
    echo "Updating existing Conda environment '${CONDA_ENV_NAME}'..."
    "${bin}" env update -n "${CONDA_ENV_NAME}" -f "${CONDA_FILE}" --prune
  else
    echo "Creating Conda environment '${CONDA_ENV_NAME}' from ${CONDA_FILE}..."
    "${bin}" env create -f "${CONDA_FILE}"
  fi
  if [[ "${extra}" == "--all" || "${extra}" == "--gpu" ]]; then
    echo "Installing PyTorch + Cellpose + StarDist into '${CONDA_ENV_NAME}'..."
    "${bin}" run -n "${CONDA_ENV_NAME}" pip install torch cellpose stardist csbdeep
  fi
  echo "Done. Launch native sidecars with: ./scripts/sidecars.sh conda-up"
}

cmd_conda_up() {
  local mode="${1:-core}"
  local bin
  bin="$(resolve_conda_bin)"
  if [[ -z "${bin}" ]]; then
    echo "Error: Neither 'mamba' nor 'conda' was found in PATH." >&2
    exit 1
  fi

  local pids=()
  cleanup() {
    echo ""
    echo "Stopping native PROJECT C.U.R.E. sidecars..."
    for p in "${pids[@]:-}"; do
      kill "${p}" 2>/dev/null || true
    done
    wait 2>/dev/null || true
  }
  trap cleanup INT TERM EXIT

  cd "${ROOT_DIR}"
  echo "Launching core native sidecars from Conda env '${CONDA_ENV_NAME}'..."
  "${bin}" run --no-capture-output -n "${CONDA_ENV_NAME}" uvicorn scripts.wsi_tile_server:app --host 127.0.0.1 --port 8001 &
  pids+=("$!")
  "${bin}" run --no-capture-output -n "${CONDA_ENV_NAME}" uvicorn scripts.vina_docking_server:app --host 127.0.0.1 --port 8003 &
  pids+=("$!")
  "${bin}" run --no-capture-output -n "${CONDA_ENV_NAME}" uvicorn scripts.anndata_bridge:app --host 127.0.0.1 --port 8004 &
  pids+=("$!")

  if [[ "${mode}" == "--all" || "${mode}" == "--gpu" ]]; then
    echo "Launching GPU/ML sidecars (CellGemma :8000, DL Nuclear Seg :8002)..."
    "${bin}" run --no-capture-output -n "${CONDA_ENV_NAME}" uvicorn scripts.cellgemma_server:app --host 127.0.0.1 --port 8000 &
    pids+=("$!")
    "${bin}" run --no-capture-output -n "${CONDA_ENV_NAME}" uvicorn scripts.dl_seg_server:app --host 127.0.0.1 --port 8002 &
    pids+=("$!")
  fi

  sleep 2
  cmd_status
  echo "Press Ctrl+C to stop all native sidecars."
  wait
}

case "${1:-status}" in
  up)          cmd_docker_up "${2:-core}" ;;
  down)        cmd_docker_down ;;
  conda-setup) cmd_conda_setup "${2:-}" ;;
  conda-up)    cmd_conda_up "${2:-core}" ;;
  status)      cmd_status ;;
  *)
    echo "Usage: $0 {up [--all]|down|conda-setup [--all]|conda-up [--all]|status}" >&2
    exit 1
    ;;
esac
