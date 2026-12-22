{
  description = "8BitDo 80ND reverse-engineering environment";

  inputs.nixpkgs.url = "https://flakehub.com/f/NixOS/nixpkgs/0";
  inputs.ghidra-jieli = {
    url = "github:kagaimiq/ghidra-jieli/b5e60122b6cd3e6b615387035994b8bed0ea1a26";
    flake = false;
  };

  outputs =
    { self, ... }@inputs:
    let
      inherit (inputs.nixpkgs) lib;

      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      forEachSupportedSystem =
        f:
        lib.genAttrs supportedSystems (
          system:
          f {
            inherit system;
            pkgs = import inputs.nixpkgs {
              inherit system;
              config.allowUnfree = true;
            };
          }
        );
    in
    {
      devShells = forEachSupportedSystem (
        { pkgs, system }:
        {
          default = pkgs.mkShellNoCC {
            packages = with pkgs; [
              binutils
              binwalk
              capstone
              curl
              dotnet-sdk
              file
              ghidra
              ilspycmd
              jq
              libusb1
              llvm
              nodejs_24
              openssl
              p7zip
              perl
              pnpm
              radare2
              ripgrep
              self.formatter.${system}
              unzip
              uv
              xxd
              yara
            ];

            GHIDRA_JIELI_SOURCE = inputs.ghidra-jieli;
          };
        }
      );

      formatter = forEachSupportedSystem ({ pkgs, ... }: pkgs.nixfmt);
    };
}
