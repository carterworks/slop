# Blood's UI library finds its Linux dependencies with `__has_include` and links them through ELF
# `.deplibs`. Neither works with Nix's split store paths, so this wrapper names every header root
# and library itself.
{ pkgs }:
let
  inherit (pkgs) lib;
  llvm = pkgs.llvmPackages;
  wgpu = pkgs.wgpu-native;
  musl = pkgs.pkgsStatic.stdenv.cc;
  libraries = with pkgs; [
    wayland
    libxcb
    libxkbcommon
    freetype
    harfbuzz
    fontconfig
    dbus
    vulkan-loader
    wgpu
  ];
  headers = {
    glibc = "${lib.getDev pkgs.glibc}/include";
    wayland = "${lib.getDev pkgs.wayland}/include";
    libxcb = "${lib.getDev pkgs.libxcb}/include";
    libxkbcommon = "${lib.getDev pkgs.libxkbcommon}/include";
    freetype = "${lib.getDev pkgs.freetype}/include";
    harfbuzz = "${lib.getDev pkgs.harfbuzz}/include";
    fontconfig = "${lib.getDev pkgs.fontconfig}/include";
    dbus = "${lib.getDev pkgs.dbus}/include";
    dbusArch = "${lib.getLib pkgs.dbus}/lib/dbus-1.0/include";
    webgpu = "${lib.getDev wgpu}/include";
  };
  headerRoots = [
    "clang"
  ]
  ++ builtins.attrNames headers
  ++ [
    "freetype/freetype2"
    "harfbuzz/harfbuzz"
    "dbus/dbus-1.0"
  ];
  search = lib.concatMapStringsSep " " (p: "-L${lib.getLib p}/lib") libraries;
in
assert lib.versions.major wgpu.version == "29";
# Blood only accepts headers whose canonical path is under the compiler's own prefix, hence copies.
pkgs.runCommand "babesia-clang" { } ''
  mkdir -p "$out/bin" "$out/include"
  cp -RL "$(${llvm.clang}/bin/clang -print-resource-dir)/include" "$out/include/clang"
  ${lib.concatStringsSep "\n" (
    lib.mapAttrsToList (name: dir: ''cp -RL ${dir} "$out/include/${name}"'') headers
  )}

  cat > "$out/bin/clang" <<'WRAPPER'
  #!${pkgs.bash}/bin/bash
  linkFlags=(-fuse-ld=lld ${search}
             -Wl,--wrap=wgpuDeviceCreateRenderPipeline,--wrap=wgpuRenderPassEncoderEnd,--wrap=wgpuDeviceRelease)
  linkLibs=(-Wl,--as-needed -lwayland-client -lxkbcommon -lxcb -lxcb-randr -lwgpu_native
            -lharfbuzz -lfontconfig -lfreetype -ldbus-1)
  # The launcher has no window. Without these it starts in less than half the time. wgpu opens Vulkan by
  # name, so nothing refers to it and the linker would drop it.
  if [ -z "''${BABESIA_NO_WINDOW-}" ]; then
    linkFlags+=(-Wl,-rpath,${lib.makeLibraryPath libraries})
    linkLibs+=(-Wl,--no-as-needed -lvulkan)
  fi
  # With __ELF__ defined, the UI's C sources also name the libraries in `.deplibs`.
  uiFlags=()
  for arg in "$@"; do
    case "$arg" in
      -c|-S|-E|-M|-MM|-fsyntax-only) linkFlags=(); linkLibs=() ;;
      */linux/*.c) uiFlags=(-U__ELF__) ;;
    esac
  done
  export NIX_CFLAGS_COMPILE=
  # The probe has no window either, and has to run on machines without any of our libraries.
  if [ -n "''${BABESIA_STATIC-}" ] && [ "''${#linkFlags[@]}" != 0 ] && [ "$*" != --version ]; then
    args=()
    for arg in "$@"; do [[ "$arg" == --target=* ]] || args+=("$arg"); done
    exec ${musl}/bin/${musl.targetPrefix}cc "''${args[@]}" -static
  fi
  exec ${llvm.clang}/bin/clang -Qunused-arguments -nostdinc -DUI_LINUX_HAS_WGPU=1 \
    ${lib.concatMapStringsSep " " (root: "-isystem @prefix@/include/${root}") headerRoots} \
    "''${uiFlags[@]}" "''${linkFlags[@]}" "$@" "''${linkLibs[@]}"
  WRAPPER
  substituteInPlace "$out/bin/clang" --replace-fail @prefix@ "$out"
  chmod +x "$out/bin/clang"
''
