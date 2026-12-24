{ pkgs, blood, clang, ... }:
let
  inherit (pkgs) lib;
  root = ../.;
  deps =
    pkgs.runCommand "babesia-blood-deps"
      {
        nativeBuildInputs = [
          blood
          pkgs.git
          pkgs.cacert
        ];
        outputHashMode = "recursive";
        outputHash = "sha256-qbcXmrfDfL/abhWmrlpQ/Bqd+kmjXRWbaESzAvJMqas=";
      }
      ''
        export HOME=$TMPDIR/home XDG_CACHE_HOME=$TMPDIR/cache
        mkdir -p "$HOME" native
        cp ${root + "/package.blood"} package.blood
        cp ${root + "/package.lock"} package.lock
        cp ${root + "/native"}/* native
        blood pkg fetch
        mv "$XDG_CACHE_HOME/blood/pkgs" "$out"
        rm -rf "$out/git" "$out/ffi-symbols"
      '';
in
pkgs.llvmPackages.stdenv.mkDerivation {
  pname = "babesia";
  version = "0.1.0";
  src = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.unions [
      (lib.fileset.fileFilter (f: f.hasExt "blood") root)
      (root + "/package.lock")
      (root + "/native")
      (root + "/share")
    ];
  };
  nativeBuildInputs = [
    blood
    pkgs.llvmPackages.lld
    pkgs.makeWrapper
    pkgs.git
  ];
  BLOOD_CC = "${clang}/bin/clang";
  buildPhase = ''
    export HOME=$TMPDIR/home XDG_CACHE_HOME=$TMPDIR/cache
    mkdir -p "$HOME" "$XDG_CACHE_HOME/blood"
    cp -R ${deps} "$XDG_CACHE_HOME/blood/pkgs"
    chmod -R u+w "$XDG_CACHE_HOME/blood/pkgs"
    blood pkg fetch --offline
    blood build babesia.main --release -o window
    BABESIA_NO_WINDOW=1 blood build babesia.cli --release -o babesia
    # For any machine with this kind of processor, however old, so without its newer instructions.
    BABESIA_STATIC=1 ${lib.optionalString pkgs.stdenv.hostPlatform.isx86_64 "BLOOD_CPU=-march=x86-64"} \
      blood build babesia.probe --release -o probe
  '';
  # `ssh`, `zfs` and `sudo` come from the system: they must match its configuration and kernel.
  installPhase = ''
    install -Dm755 babesia $out/bin/babesia
    install -Dm755 window $out/libexec/babesia/bin/babesia
    install -Dm644 -t $out/libexec/babesia/share/babesia share/*
    install -Dm755 probe $out/libexec/babesia/share/babesia/probe-${pkgs.stdenv.hostPlatform.uname.processor}
    install -Dm644 share/babesia.desktop $out/share/applications/babesia.desktop
    install -Dm644 share/babesia.svg $out/share/icons/hicolor/scalable/apps/babesia.svg
    makeWrapper $out/libexec/babesia/bin/babesia $out/libexec/babesia/window --suffix PATH : ${
      lib.makeBinPath [
        pkgs.git
        pkgs.glib
        pkgs.xdg-utils
        pkgs.openssh
      ]
    }
  '';
  meta.mainProgram = "babesia";
}
