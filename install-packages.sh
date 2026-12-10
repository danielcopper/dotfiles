#!/usr/bin/env bash
# Install OS packages for the given class.
# Per-class backend:
#   arch / wsl-arch  -> pacman, reads packages/common.pkglist + packages/<class>.pkglist
#   steamdeck        -> linuxbrew (root is read-only on SteamOS),
#                       reads packages/steamdeck.brewlist
#                       plus flatpak for apps unavailable as Linux brew formulae,
#                       reads packages/steamdeck.flatpaklist
#                       plus the Ghostty AppImage (install_ghostty_appimage)
#   debian           -> apt, reads packages/debian.pkglist
# arch and steamdeck then take Ctrl+Alt+T from Konsole (release_konsole_shortcut).
set -euo pipefail

CLASS=${1:?usage: $0 <arch|debian|steamdeck|wsl-arch>}
DIR="$(dirname "$(readlink -f "$0")")"

# Read the names in the list file $1 into $entries, one per line, without
# blank lines and `#` comments. Returns 1, saying why, when the file is missing
# or lists nothing.
read_list() {
  local list=$1
  if [[ ! -f "$list" ]]; then
    echo "skipping (not found): $list"
    return 1
  fi
  entries=$(grep -vE '^(#|$)' "$list" || true)
  if [ -z "$entries" ]; then
    echo "no entries in $list"
    return 1
  fi
}

install_pacman() {
  if ! command -v pacman >/dev/null 2>&1; then
    echo "pacman not found; cannot install packages on this system" >&2
    exit 1
  fi

  # Enable colour output in /etc/pacman.conf if currently commented.
  # Idempotent: noop if Color is already active.
  if grep -q '^#Color' /etc/pacman.conf; then
    echo "enabling Color in /etc/pacman.conf"
    sudo sed -i 's/^#Color/Color/' /etc/pacman.conf
  fi

  for list in "$DIR/packages/common.pkglist" "$DIR/packages/${CLASS}.pkglist"; do
    read_list "$list" || continue
    echo "installing from $list"
    echo "$entries" | sudo pacman -S --needed --noconfirm -
  done
}

install_brew() {
  # Bootstrap linuxbrew if missing.
  if ! command -v brew >/dev/null 2>&1; then
    if [ -x /home/linuxbrew/.linuxbrew/bin/brew ]; then
      eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"
    else
      echo "linuxbrew not installed; bootstrapping..."
      NONINTERACTIVE=1 /bin/bash -c \
        "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
      eval "$(/home/linuxbrew/.linuxbrew/bin/brew shellenv)"
    fi
  fi

  local list="$DIR/packages/steamdeck.brewlist"
  read_list "$list" || return 0
  echo "installing/upgrading from $list"
  # `brew install` is idempotent on already-installed packages (warns + exit 0).
  # `brew upgrade` then catches new versions of installed packages.
  echo "$entries" | xargs -r brew install
  echo "$entries" | xargs -r brew upgrade || true
}

install_flatpak() {
  if ! command -v flatpak >/dev/null 2>&1; then
    echo "flatpak not found; cannot install flatpak apps on this system" >&2
    exit 1
  fi

  local list="$DIR/packages/${CLASS}.flatpaklist"
  read_list "$list" || return 0
  echo "installing flatpaks from $list"
  # `flatpak install --noninteractive` is idempotent: already-installed apps
  # exit 0 with a "is already installed" message.
  echo "$entries" | xargs -r flatpak install --user -y --noninteractive flathub

  # Flatpaks read config from their sandbox XDG_CONFIG_HOME
  # (~/.var/app/<id>/config), not from ~/.config. For wezterm two pieces
  # are needed: (1) expose the host's ~/.config/wezterm into the sandbox
  # via xdg-config:ro, and (2) point wezterm at the file via
  # WEZTERM_CONFIG_FILE. The filesystem override alone doesn't help —
  # wezterm still searches its own sandbox XDG_CONFIG_HOME by default.
  # `flatpak override` rewrites the per-app override file each call, so
  # this is idempotent.
  if printf '%s\n' "$entries" | grep -qx 'org.wezfurlong.wezterm'; then
    flatpak override --user \
      --filesystem=xdg-config/wezterm:ro \
      --env=WEZTERM_CONFIG_FILE="$HOME/.config/wezterm/wezterm.lua" \
      org.wezfurlong.wezterm
  fi
}

install_ghostty_appimage() {
  local version=1.4.0
  local sha256=50ad4f8b54a01e7d41426e7d12ffae9c88aa1c516ac140755e2bca596e1d2ae6
  local url="https://github.com/pkgforge-dev/ghostty-appimage/releases/download/v$version/Ghostty-$version-x86_64.AppImage"
  local bin="$HOME/.local/bin/ghostty"
  local data="${XDG_DATA_HOME:-$HOME/.local/share}"

  if [ "$(uname -m)" != x86_64 ]; then
    echo "ghostty: no AppImage for $(uname -m) pinned here; skipping" >&2
    return 0
  fi

  # Global, not local: when set -e aborts inside the function, bash drops its
  # locals before the EXIT trap runs.
  ghostty_tmp="$(mktemp -d)"
  trap 'rm -rf -- "$ghostty_tmp"' EXIT
  if [ -f "$bin" ] && echo "$sha256  $bin" | sha256sum --check --status -; then
    echo "ghostty $version already installed"
  else
    echo "installing ghostty $version"
    curl -fsSL -o "$ghostty_tmp/ghostty" "$url"
    if ! echo "$sha256  $ghostty_tmp/ghostty" | sha256sum --check --quiet -; then
      echo "ghostty: $url does not match the pinned SHA-256; run again, or pin the release anew (README, \"Ghostty\")" >&2
      exit 1
    fi
    install -Dm755 "$ghostty_tmp/ghostty" "$bin"
  fi

  (cd "$ghostty_tmp" && "$bin" --appimage-extract com.mitchellh.ghostty.png >/dev/null &&
    "$bin" --appimage-extract com.mitchellh.ghostty.desktop >/dev/null)
  install -Dm644 "$ghostty_tmp/squashfs-root/com.mitchellh.ghostty.png" \
    "$data/icons/hicolor/256x256/apps/com.mitchellh.ghostty.png"
  sed -e "s|^Exec=ghostty|Exec=$bin|" -e "s|^TryExec=ghostty|TryExec=$bin|" \
    "$ghostty_tmp/squashfs-root/com.mitchellh.ghostty.desktop" >"$ghostty_tmp/ghostty.desktop"
  install -Dm644 "$ghostty_tmp/ghostty.desktop" "$data/applications/com.mitchellh.ghostty.desktop"
  rm -rf -- "$ghostty_tmp"
  trap - EXIT
}

# A running kglobalaccel holds its shortcuts in memory; kglobalshortcutsrc reaches it only at its next start.
release_konsole_shortcut() {
  local konsole=(org.kde.konsole.desktop _launch Konsole Konsole)
  local ctrl_alt_t=201326676 keys
  if busctl --user status org.kde.kglobalaccel >/dev/null 2>&1; then
    keys="$(busctl --user call org.kde.kglobalaccel /kglobalaccel org.kde.KGlobalAccel \
      shortcut as 4 "${konsole[@]}")"
    if [[ " $keys " != *" $ctrl_alt_t "* ]]; then
      echo "Konsole does not hold Ctrl+Alt+T"
      return 0
    fi
    busctl --user call org.kde.kglobalaccel /kglobalaccel org.kde.KGlobalAccel \
      setForeignShortcutKeys 'asa(ai)' 4 "${konsole[@]}" 0
    echo "Ctrl+Alt+T released from Konsole"
  elif command -v kwriteconfig6 >/dev/null 2>&1; then
    keys="$(kreadconfig6 --file kglobalshortcutsrc --group services --group org.kde.konsole.desktop --key _launch)"
    if [ -n "$keys" ] && [[ "$keys" != *Ctrl+Alt+T* ]]; then
      echo "Konsole does not hold Ctrl+Alt+T"
      return 0
    fi
    kwriteconfig6 --file kglobalshortcutsrc --group services --group org.kde.konsole.desktop --key _launch none
    echo "Ctrl+Alt+T released from Konsole in kglobalshortcutsrc"
  else
    echo "no KDE found; Konsole's Ctrl+Alt+T left alone"
  fi
}

install_apt() {
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "apt-get not found; cannot install packages on this system" >&2
    exit 1
  fi

  local list="$DIR/packages/${CLASS}.pkglist"
  read_list "$list" || return 0

  # Nothing may wait for an answer in an unattended run. DEBIAN_FRONTEND
  # takes debconf's default for a package's configuration questions; the two
  # dpkg options answer dpkg's own prompt for a config file changed both
  # locally and in the package: dpkg's default action where there is one,
  # else the local file stays.
  local apt=(sudo env DEBIAN_FRONTEND=noninteractive apt-get
    -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

  # mise is not in Debian. For Debian 11+ mise's docs add its apt repository
  # through extrepo, Debian's tool for external repositories with a pinned
  # signing key: https://mise.jdx.dev/installing-mise.html#apt
  # `extrepo enable` leaves an enabled repository as it is.
  "${apt[@]}" update
  "${apt[@]}" install -y extrepo
  sudo extrepo enable mise
  "${apt[@]}" update

  echo "installing from $list"
  echo "$entries" | xargs -r "${apt[@]}" install -y
}

case "$CLASS" in
  arch)           install_pacman; release_konsole_shortcut ;;
  wsl-arch)       install_pacman ;;
  debian)         install_apt ;;
  steamdeck)      install_brew; install_flatpak; install_ghostty_appimage; release_konsole_shortcut ;;
  *)
    echo "unknown class: $CLASS" >&2
    echo "supported: arch, debian, steamdeck, wsl-arch" >&2
    exit 1
    ;;
esac
