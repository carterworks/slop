{ pkgs }:
let
  version = "0.0.22";
  hosts = {
    x86_64-linux = {
      name = "linux-x86_64";
      sha256 = "f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b";
    };
    aarch64-linux = {
      name = "linux-arm64";
      sha256 = "2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468";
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
    sha256 = "1jqg9yfax4ajikpqa42iwbsgckm25dxrr3fyh911gq6cfrh12ppa";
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
