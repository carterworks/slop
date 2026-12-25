{
  description = "Babesia, a storage analyzer and ZFS manager drawn in blue dots, written in Blood";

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
            clang = import ./nix/clang.nix { inherit pkgs; };
          }
        );
    in
    {
      packages = eachSystem (args: rec {
        babesia = import ./nix/package.nix args;
        default = babesia;
      });

      # A machine with a pool of its own, where the changes can be real.
      checks = eachSystem (args: {
        zfs = import ./nix/vm.nix args;
      });

      devShells = eachSystem (
        { pkgs, blood, clang }:
        {
          default = pkgs.mkShell {
            packages = [
              blood
              pkgs.llvmPackages.lld
              pkgs.git
              pkgs.glib
              pkgs.xdg-utils
            ];
            BLOOD_CC = "${clang}/bin/clang";
          };
        }
      );
    };
}
