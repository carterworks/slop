{
  lib,
  stdenv,
  fetchurl,
  autoPatchelfHook,
  zstd,
  runtimeShell,
  libglvnd,
  libice,
  libsm,
  libx11,
  libxt,
  vulkan-loader,
}:

let
  version = "0.7.5";
  platforms = {
    aarch64-darwin = {
      asset = "darwin-arm64.tar.xz";
      hash = "sha256-bSeFFXk8tco5xZTW+mH7EcuFsTLBCxQu9YFY1wtFUq8=";
    };
    x86_64-linux = {
      asset = "linux-x64.tar.zst";
      hash = "sha256-b7J3694nwkVGRaY+aM6Tp6fn3oJ2bkyYzzW8WhmjKsU=";
    };
  };
  platform = platforms.${stdenv.hostPlatform.system};
  inherit (stdenv.hostPlatform) isDarwin isLinux;
in
stdenv.mkDerivation {
  pname = "baku";
  inherit version;

  src = fetchurl {
    url = "https://github.com/anomalyco/baku/releases/download/v${version}/baku-${version}-${platform.asset}";
    inherit (platform) hash;
  };

  nativeBuildInputs = lib.optionals isLinux [
    autoPatchelfHook
    zstd
  ];
  buildInputs = lib.optionals isLinux [
    libglvnd
    libice
    libsm
    libx11
    libxt
    stdenv.cc.cc.lib
    vulkan-loader
  ];

  # GPU vendors' own libraries, which only machines with their hardware need.
  autoPatchelfIgnoreMissingDeps = [
    "libamdhip64.so.*"
    "libcuda.so.1"
    "libze_loader.so.1"
  ];

  dontConfigure = true;
  dontBuild = true;
  dontStrip = true;
  dontFixup = isDarwin;

  installPhase = ''
    runHook preInstall

    mkdir -p "$out/bin" "$out/libexec/baku"
    cp -R . "$out/libexec/baku"
    ${lib.optionalString isLinux ''rm "$out/libexec/baku/lib/lib/"lib{SDL3,vulkan}.so*''}
    printf '#!%s\nexec "%s" "$@"\n' ${runtimeShell} "$out/libexec/baku/bin/ba" > "$out/bin/ba"
    chmod +x "$out/bin/ba"

    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    HOME="$TMPDIR" "$out/bin/ba" --version | grep -F '${version}'
  '';

  meta = {
    description = "Headless Blender, scripted in JavaScript";
    homepage = "https://github.com/anomalyco/baku";
    license = lib.licenses.gpl3Plus;
    mainProgram = "ba";
    platforms = builtins.attrNames platforms;
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
  };
}
