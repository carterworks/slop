{
  description = "Media diet tracker: where you've spent your eyes";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      version = "0.0.19";
      archives = {
        x86_64-linux = {
          host = "linux-x86_64";
          sha256 = "1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8";
        };
        aarch64-linux = {
          host = "linux-arm64";
          sha256 = "248d179c4d42c238a05ab8508b5de2c9ee32782290532274e8056393e46d1e90";
        };
        aarch64-darwin = {
          host = "macos-arm64";
          sha256 = "7cbb55dae59d7224e2d1fb1c6a204a4d360105c258f7a8a0e463637ced922128";
        };
      };
      eachSystem =
        f:
        nixpkgs.lib.mapAttrs (system: archive: f nixpkgs.legacyPackages.${system} archive) archives;

      blood =
        pkgs: archive:
        pkgs.stdenvNoCC.mkDerivation {
          pname = "blood";
          inherit version;
          src = pkgs.fetchurl {
            url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-${archive.host}.tar.gz";
            inherit (archive) sha256;
          };
          sourceRoot = ".";
          dontConfigure = true;
          dontBuild = true;
          # The compiler refuses its std-store if its own bytes change, so no stripping or patchelf.
          # On NixOS it therefore needs nix-ld.
          dontFixup = true;
          installPhase = ''
            mkdir -p $out/libexec/blood $out/bin
            cp -r blood blood-dev std-store $out/libexec/blood/
            ln -s $out/libexec/blood/blood $out/bin/blood
          '';
        };
    in
    {
      devShells = eachSystem (
        pkgs: archive: {
          default = pkgs.mkShell {
            packages = [
              (blood pkgs archive)
              pkgs.clang
              # GNU ld rejects the TLS symbols in Blood's standard library.
              pkgs.lld
            ];

            BLOOD_CC = "${pkgs.clang}/bin/clang";
            # The flake pins the compiler, so never let blood download another one into ~/.blood.
            BLOOD_TOOLCHAIN_AUTO = "0";
            TZDIR = "${pkgs.tzdata}/share/zoneinfo";
          };
        }
      );
    };
}
