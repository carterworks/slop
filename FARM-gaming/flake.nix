{
  description = "Browser game set on a simulated 2006 internet";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      eachSystem =
        f:
        nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (
          system: f nixpkgs.legacyPackages.${system}
        );
    in
    {
      devShells = eachSystem (pkgs: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_24
            pnpm
            chromium
          ];

          shellHook = ''
            export CHROME_PATH="''${CHROME_PATH:-${pkgs.lib.getExe pkgs.chromium}}"
          '';
        };
      });
    };
}
