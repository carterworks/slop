{
  lib,
  stdenv,
  mkShell,
  callPackage,
  ffmpeg,
  imagemagick,
  librsvg,
  nixpkgsRev,
}:

let
  baku = callPackage ./baku.nix { };
in
mkShell {
  # Baku has no build for ARM Linux.
  packages = [
    ffmpeg
    imagemagick
    librsvg
  ]
  ++ lib.optional (lib.meta.availableOn stdenv.hostPlatform baku) baku;

  # Rendering on an AMD GPU needs about 700 MB of ROCm. A flake cannot see the hardware
  # when it is evaluated, so this looks when the shell opens and only then downloads it.
  shellHook = lib.optionalString stdenv.hostPlatform.isLinux ''
    if grep -qsx 0x1002 /sys/class/drm/card*/device/vendor; then
      if rocm=$(nix --extra-experimental-features 'nix-command flakes' build --no-link --print-out-paths \
        'github:NixOS/nixpkgs/${nixpkgsRev}#rocmPackages.clr^out'); then
        export LD_LIBRARY_PATH="$rocm/lib''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
      else
        echo 'Could not fetch ROCm; ba will not be able to render on the AMD GPU.' >&2
      fi
      unset rocm
    fi
  '';
}
