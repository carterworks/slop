{
  description = "Coppermind, a drive for files kept on your own machine, written in Blood";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      eachSystem =
        f:
        nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (
          system:
          let
            pkgs = nixpkgs.legacyPackages.${system};
          in
          f {
            inherit pkgs;
            blood = import ./nix/blood.nix { inherit pkgs; };
          }
        );
    in
    {
      packages = eachSystem (args: rec {
        coppermind = import ./nix/package.nix args;
        default = coppermind;
      });

      devShells = eachSystem (
        { pkgs, blood }:
        {
          default = pkgs.mkShell {
            packages = [
              blood
              pkgs.llvmPackages.lld
              pkgs.git
              pkgs.ffmpeg-headless
              pkgs.poppler-utils
              pkgs.curl
              pkgs.file
            ];
            BLOOD_CC = "${pkgs.llvmPackages.clang}/bin/clang";
          };
        }
      );
    };
}
