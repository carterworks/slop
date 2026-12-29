{
  description = "Turns YouTube videos into private podcast feeds";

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
          packages = with pkgs; [
            go
            yt-dlp
            ffmpeg
          ];
        };
        artwork = pkgs.callPackage ./assets/artwork/shell.nix { nixpkgsRev = nixpkgs.rev; };
      });
    };
}
