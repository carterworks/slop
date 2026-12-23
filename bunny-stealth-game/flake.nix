{
  description = "Browser stealth game about a bunny, written in Blood";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      bloodVersion = "0.0.19";
      bloodArchives = {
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
        nixpkgs.lib.genAttrs (builtins.attrNames bloodArchives) (
          system: f nixpkgs.legacyPackages.${system} bloodArchives.${system}
        );
      bloodFor =
        pkgs: archive:
        pkgs.stdenv.mkDerivation {
          pname = "blood";
          version = bloodVersion;
          src = pkgs.fetchurl {
            url = "https://github.com/anomalyco/blood/releases/download/v${bloodVersion}/blood-${bloodVersion}-${archive.host}.tar.gz";
            inherit (archive) sha256;
          };
          sourceRoot = ".";
          # `std-store` only loads into the exact `blood` it shipped with, so the binary must stay
          # byte-for-byte as released. On NixOS that means running it needs nix-ld.
          dontFixup = true;
          # `blood` looks for `std-store` beside its real path, so they stay in one folder.
          installPhase = ''
            mkdir -p $out/bin $out/lib/blood
            cp -r blood blood-dev std-store share LICENSE THIRD-PARTY-NOTICES.md $out/lib/blood
            ln -s ../lib/blood/blood $out/bin/blood
          '';
        };
    in
    {
      packages = eachSystem (pkgs: archive: { blood = bloodFor pkgs archive; });

      devShells = eachSystem (
        pkgs: archive:
        let
          clang = pkgs.llvmPackages.clang.override { inherit (pkgs.llvmPackages) bintools; };
        in
        {
          default = pkgs.mkShell {
            packages = [
              (bloodFor pkgs archive)
              clang
              pkgs.lld
              pkgs.nodejs
              pkgs.pnpm
            ];
            # Left alone, Blood calls the bare `clang` and `ld.lld`, which can't find glibc on NixOS.
            BLOOD_CC = "${clang}/bin/clang";
            BLOOD_DIRECT_LD = "0";
            # Nix's hardening flags are for native code; Clang rejects some of them for wasm32.
            hardeningDisable = [ "all" ];
          };
        }
      );
    };
}
