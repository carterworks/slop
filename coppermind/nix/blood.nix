{ pkgs }:
let
  version = "0.0.28";
  hosts = {
    x86_64-linux = {
      name = "linux-x86_64";
      sha256 = "6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b";
    };
    aarch64-linux = {
      name = "linux-arm64";
      sha256 = "657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce";
    };
  };
  host = hosts.${pkgs.stdenv.hostPlatform.system};
in
pkgs.llvmPackages.stdenv.mkDerivation {
  pname = "blood";
  inherit version;
  src = pkgs.fetchurl {
    url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-${host.name}.tar.gz";
    inherit (host) sha256;
  };
  compilerSource = pkgs.fetchurl {
    url = "https://codeload.github.com/anomalyco/blood/tar.gz/refs/tags/v${version}";
    sha256 = "e17887a617fc51a5b75e21d86ca3c5bb9fe53cf51bafbd142d64c20af16fdb31";
  };
  nativeBuildInputs = [
    pkgs.patchelf
    pkgs.llvmPackages.clang
  ];
  dontUnpack = true;
  dontFixup = true;
  # The shipped std-store only loads into the exact ELF image it was released with. Patching the
  # interpreter for NixOS changes that image, so the store is rebuilt from source to match.
  installPhase = ''
    mkdir -p $out/bin
    tar xf $src -C $out/bin blood
    patchelf --set-interpreter ${pkgs.stdenv.cc.bintools.dynamicLinker} $out/bin/blood
    export HOME=$TMPDIR/home
    export BLOOD_CC=${pkgs.llvmPackages.clang}/bin/clang
    mkdir -p "$HOME" compiler-src
    tar xf $compilerSource --strip-components=1 -C compiler-src
    mkdir -p $out/share/blood
    cp -r compiler-src/skills/blood $out/share/blood/skill
    cd compiler-src
    $out/bin/blood build --std-store $out/bin/std-store
  '';
}
