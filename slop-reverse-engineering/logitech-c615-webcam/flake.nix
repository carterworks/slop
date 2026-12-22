{
  description = "Logitech C615 reverse-engineering environment";

  inputs.nixpkgs.url = "https://flakehub.com/f/NixOS/nixpkgs/0";

  outputs =
    { self, nixpkgs }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forEachSystem = nixpkgs.lib.genAttrs supportedSystems;
    in
    {
      devShells = forEachSystem (
        system:
        let
          pkgs = import nixpkgs {
            inherit system;
            config.allowUnfree = true;
          };
        in
        {
          default = pkgs.mkShellNoCC {
            packages = with pkgs; [
              binutils
              binwalk
              cabextract
              dotnet-sdk
              file
              ghidra
              ilspycmd
              jq
              libusb1
              llvm
              mdf2iso
              openssl
              osslsigncode
              p7zip
              radare2
              self.formatter.${system}
              unzip
              uv
              xxd
              yara
            ];

            LIBUSB_PATH = "${pkgs.libusb1}/lib/libusb-1.0${pkgs.stdenv.hostPlatform.extensions.sharedLibrary}";
          };
        }
      );

      formatter = forEachSystem (system: nixpkgs.legacyPackages.${system}.nixfmt);
    };
}
