{
  description = "kweb — a KOReader web UI plugin, plus a pinned KOReader to test it against";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      # The release tarball this pins is x86_64 only; that is the build the
      # Kindle runs and the one dev/run-local.sh starts.
      systems = [ "x86_64-linux" ];
      each = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      version = "2026.03";
    in
    {
      packages = each (pkgs: rec {
        koreader = pkgs.stdenvNoCC.mkDerivation {
          pname = "koreader-linux-x86_64";
          inherit version;
          src = pkgs.fetchurl {
            url = "https://github.com/koreader/koreader/releases/download/v${version}/koreader-linux-x86_64-v${version}.tar.xz";
            hash = "sha256-L+Tlu3lz4w46OTL5NwtUnWzCYnKsq6Rxw168r4HHQa8=";
          };
          dontConfigure = true;
          dontBuild = true;
          sourceRoot = ".";
          # stdenv's fixup rewrites DT_RPATH to DT_RUNPATH, which breaks the
          # bundle's $ORIGIN lookups (common/ssl.so then cannot find
          # libs/libssl.so.60). Ship the release tarball unmodified.
          dontFixup = true;
          installPhase = ''
            mkdir -p $out
            cp -a ./. $out/
          '';
        };
        default = koreader;
      });

      devShells = each (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.xvfb-run pkgs.unzip pkgs.curl pkgs.nodejs pkgs.chromium ];

          shellHook = ''
            # KOReader has to be writable (the harness symlinks the plugin into
            # its plugins/), so the store copy is materialised under /tmp.
            export KOREADER_DIR="''${KOREADER_DIR:-/tmp/ko/lib/koreader-${version}}"
            if [ ! -d "$KOREADER_DIR" ]; then
              mkdir -p "$(dirname "$KOREADER_DIR")"
              cp -a ${self.packages.${pkgs.stdenv.hostPlatform.system}.koreader}/lib/koreader "$KOREADER_DIR"
              chmod -R u+w "$KOREADER_DIR"
            fi
          '';
        };
      });

      apps = each (pkgs:
        let
          e2e = pkgs.writeShellApplication {
            name = "kweb-e2e";
            runtimeInputs = [ pkgs.curl pkgs.nodejs ];
            text = ''exec ${self}/dev/e2e.sh "$@"'';
          };
          uiE2e = pkgs.writeShellApplication {
            name = "kweb-ui-e2e";
            runtimeInputs = [ pkgs.nodejs pkgs.chromium ];
            text = ''exec node ${self}/dev/ui-e2e.mjs "$@"'';
          };
        in
        {
          e2e = {
            type = "app";
            program = "${e2e}/bin/kweb-e2e";
            meta = {
              description = "Run dev/e2e.sh against a kweb instance (BASE=http://host:port)";
            };
          };
          ui-e2e = {
            type = "app";
            program = "${uiE2e}/bin/kweb-ui-e2e";
            meta = {
              description = "Run the deterministic frontend E2E suite in headless Chromium";
            };
          };
        });
    };
}
