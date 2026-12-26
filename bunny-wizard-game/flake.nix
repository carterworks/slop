{
  description = "Cozy browser game about a bunny wizard, in Three.js";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      eachSystem =
        f:
        nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ] (
          system: f nixpkgs.legacyPackages.${system}
        );
    in
    {
      devShells = eachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_24
            pkgs.pnpm
            pkgs.ffmpeg
            pkgs.unzip
            # The game's GLSL goes through these to become WGSL.
            pkgs.glslang
            pkgs.spirv-tools
            pkgs.wgpu-utils
          ]
          ++ pkgs.lib.optional pkgs.stdenv.isLinux pkgs.chromium;
          # tools/play.mjs drives this browser; elsewhere it looks for an installed Chrome.
          CHROMIUM = pkgs.lib.optionalString pkgs.stdenv.isLinux "${pkgs.chromium}/bin/chromium";
        };
      });
    };
}
