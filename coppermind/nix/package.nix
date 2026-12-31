{ pkgs, blood }:
let
  inherit (pkgs) lib;
  root = ../.;
  deps =
    pkgs.runCommand "coppermind-blood-deps"
      {
        nativeBuildInputs = [
          blood
          pkgs.git
          pkgs.cacert
        ];
        outputHashMode = "recursive";
        outputHash = "sha256-p7lP5jILb5ZkQzFENxjIvSmhbbCKDs6MuhB4B/tgbnQ=";
      }
      ''
        export HOME=$TMPDIR/home XDG_CACHE_HOME=$TMPDIR/cache
        # The cache may not lie inside the checkout.
        mkdir -p "$HOME" checkout
        cd checkout
        cp ${root + "/package.blood"} package.blood
        cp ${root + "/package.lock"} package.lock
        blood pkg fetch
        mv "$XDG_CACHE_HOME/blood/v1/pkgs" "$out"
        rm -rf "$out/git"
      '';
in
pkgs.llvmPackages.stdenv.mkDerivation {
  pname = "coppermind";
  version = "0.1.0";
  src = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.unions [
      (root + "/src")
      (root + "/package.blood")
      (root + "/package.lock")
    ];
  };
  nativeBuildInputs = [
    blood
    pkgs.llvmPackages.lld
    pkgs.makeWrapper
    pkgs.git
  ];
  BLOOD_CC = "${pkgs.llvmPackages.clang}/bin/clang";
  buildPhase = ''
    export HOME=$TMPDIR/home XDG_CACHE_HOME=$TMPDIR/cache
    mkdir -p "$HOME" "$XDG_CACHE_HOME/blood/v1"
    cp -R ${deps} "$XDG_CACHE_HOME/blood/v1/pkgs"
    chmod -R u+w "$XDG_CACHE_HOME/blood/v1/pkgs"
    blood pkg fetch --offline
    blood build coppermind.main --release --offline -o coppermind
  '';
  installPhase = ''
    install -Dm755 coppermind $out/bin/coppermind
    wrapProgram $out/bin/coppermind --prefix PATH : ${
      lib.makeBinPath [
        pkgs.curl
        pkgs.ffmpeg-headless
        pkgs.poppler-utils
      ]
    }
  '';
  meta.mainProgram = "coppermind";
}
