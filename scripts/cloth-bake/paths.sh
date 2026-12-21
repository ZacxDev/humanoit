# Sourced by setup.sh. Resolves the same locations as services/humanoit-home.mjs:
# everything under HUMANOIT_HOME (default ~/Humanoit). Without HUMANOIT_HOME an
# existing older folder stays in use until the new one exists.
home=${HUMANOIT_HOME:-"$HOME/Humanoit"}
# Setup changes directory, so a relative root would scatter files.
case $home in /*) ;; *) echo 'HUMANOIT_HOME requires an absolute path.' >&2; exit 1 ;; esac
prefer() {
  if [ -z "${HUMANOIT_HOME:-}" ] && [ ! -e "$1" ] && [ -e "$2" ]; then echo "$2"; else echo "$1"; fi
}
root=${FORMA_NEDO_HOME:-$(prefer "$home/Runtimes/cloth-bake" "$HOME/.local/share/ultrahuman/cloth-bake")}
case $root in /*) ;; *) root="$PWD/$root" ;; esac
# uv keeps its cache and the Python it downloads in the data root, not its shared stores.
export UV_CACHE_DIR="$home/Caches/uv" UV_PYTHON_INSTALL_DIR="$home/Runtimes/python" UV_PYTHON_PREFERENCE=only-managed
# The probes use the same kernel and native-library caches as Companion.
HUMANOIT_CLOTH_CACHE=$(prefer "$home/Caches/cloth-native" "$HOME/.cache/forma/cloth")
export HUMANOIT_HOME="$home" WARP_CACHE_PATH="$home/Caches/warp" HUMANOIT_CLOTH_CACHE
