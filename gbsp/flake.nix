{
  description = "GBSP (Gaming Browser: Secondary Projection): a hub, its game plugins and their adapters";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      pkgs = nixpkgs.legacyPackages.x86_64-linux;

      # Every client is in one pnpm workspace, so one fetch under one hash pins all their
      # dependencies, and one build makes each client's dist, at $out/<id>.
      clients = pkgs.stdenvNoCC.mkDerivation (finalAttrs: {
        pname = "gbsp-clients";
        version = "0";
        # Only the workspace, so that a change to the hub does not rebuild the clients.
        src = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions ([ ./pnpm-workspace.yaml ./pnpm-lock.yaml ]
            ++ pkgs.lib.optional (builtins.pathExists ./clients) ./clients
            ++ map (id: ./games/${id}/client)
              (builtins.filter (id: builtins.pathExists ./games/${id}/client/package.json)
                (builtins.attrNames (builtins.readDir ./games))));
        };
        nativeBuildInputs = with pkgs; [ nodejs pnpm_11 pnpmConfigHook ];
        pnpmDeps = pkgs.fetchPnpmDeps {
          inherit (finalAttrs) pname version src;
          pnpm = pkgs.pnpm_11;
          fetcherVersion = 5;
          hash = "sha256-Znqs6W9EVlsy3LaKNvFuJs/MKFnxSxpX2iksctY+A88=";
        };
        buildPhase = "pnpm -r build";
        installPhase = ''
          mkdir $out
          for dist in games/*/client/dist; do
            game=''${dist%/client/dist}
            cp -r $dist $out/''${game#games/}
          done
        '';
      });

      # Not buildDotnetModule: its build flags (a runtime, a version) would make this DLL differ
      # from the one `dotnet build -c Release` gives in the big-walk shell.
      bigWalkAdapter = pkgs.stdenvNoCC.mkDerivation (finalAttrs: pkgs.dotnetCorePackages.addNuGetDeps {
        nugetDeps = ./games/big-walk/adapter/nuget-deps.json;
      } {
        # No version: MSBuild reads the environment as properties, and $version would become the
        # DLL's own.
        name = "big-walk-adapter";
        src = ./games/big-walk/adapter;
        nativeBuildInputs = [ pkgs.dotnet-sdk_8 ];
        # Directory.Build.targets references the packages under NuGetPackageRoot, which NuGet
        # leaves empty when it finds them in the fallback folder Nix puts them in.
        linkNugetPackages = true;
        # fetch-deps runs only up to the configure phase, so the restore must happen there.
        configurePhase = "dotnet restore";
        buildPhase = "dotnet build --no-restore -c Release";
        installPhase = "install -Dm444 -t $out dist/gbsp-big-walk.dll";
      } finalAttrs);

      hub = extra: pkgs.buildGoModule (pkgs.lib.recursiveUpdate {
        pname = "gbsp";
        version = "0";
        src = self;
        vendorHash = null;
        env.CGO_ENABLED = 0;
        subPackages = [ "cmd/gbsp" ];
        preBuild = ''
          cp -r ${clients}/big-walk/. games/big-walk/client/dist/
          cp -r ${clients}/cyberpunk-2077/. games/cyberpunk-2077/client/dist/
          cp -r ${clients}/noita/. games/noita/client/dist/
          cp -r ${clients}/deep-rock-galactic/. games/deep-rock-galactic/client/dist/
          cp -r ${clients}/control/. games/control/client/dist/
          cp -r ${clients}/animal-well/. games/animal-well/client/dist/
          cp -r ${clients}/demo/. games/demo/client/dist/
          cp ${bigWalkAdapter}/gbsp-big-walk.dll games/big-walk/adapter/dist/
        '';
        meta.mainProgram = "gbsp";
      } extra);

      # The Go tests, where the sandbox lets nothing be written outside the build's own folder, so
      # that a test writing into a real game's folders fails (CONTRIBUTING rule 9). The race
      # detector runs on what serves, so that a reader's cache without a lock fails too.
      goTests = pkgs.stdenv.mkDerivation {
        name = "gbsp-go-tests";
        src = self;
        nativeBuildInputs = [ pkgs.go pkgs.zbar ];
        buildPhase = ''
          export GOCACHE=$TMPDIR/go-cache GOPATH=$TMPDIR/go GOTOOLCHAIN=local
          CGO_ENABLED=0 go test ./...
          CGO_ENABLED=1 go test -race ./cmd/gbsp ./core $(go list ./games/... | grep -E '^gbsp/games/[^/]+$')
        '';
        installPhase = "touch $out";
      };

      # Every shell turns the repo's git hooks on, so that there is no step to forget. The path is
      # relative, so each worktree runs the hooks of the branch it has out.
      hooks = ''
        top=$(git rev-parse --show-toplevel 2> /dev/null) || top=
        if [ -x "$top/.githooks/pre-commit" ] && [ -x "$top/gbsp/check" ] && [ "$(git config core.hooksPath)" != .githooks ]; then
          git config core.hooksPath .githooks
        fi
      '';

      # What the hub, the clients, their tests and the gate's linters need. A game that needs more
      # gets a shell of its own, named after its id, so that no one fetches another game's toolchain.
      hubTools = with pkgs; [
        go
        nodejs
        pnpm
        chromium
        zbar
        go-tools
        oxlint
        shellcheck
      ];

      # Driving a game from a script on Hyprland: screenshots and pointer input. tools/game also
      # needs hyprctl and steam-run, which come with the Hyprland and Steam it drives.
      driveTools = with pkgs; [
        grim
        wlrctl
        jq
        imagemagick
      ];
    in
    {
      packages.x86_64-linux.default = hub { };

      # The hub for Windows, cross-compiled here so that a release needs no Windows machine. Its
      # tests run on Windows in CI instead.
      # overrideAttrs, because buildGoModule sets GOOS itself from the platform it builds for.
      # Not stripped: the strip here is for Linux programs.
      packages.x86_64-linux.windows = (hub { doCheck = false; dontStrip = true; }).overrideAttrs (old: {
        env = old.env // { GOOS = "windows"; };
        postInstall = "mv $out/bin/windows_amd64/gbsp.exe $out/bin/ && rmdir $out/bin/windows_amd64";
      });

      packages.x86_64-linux.big-walk-adapter = bigWalkAdapter;

      checks.x86_64-linux = { inherit (self.packages.x86_64-linux) default windows; go-tests = goTests; };

      homeManagerModules.default = import ./nix/home-manager.nix self;
      nixosModules.default = import ./nix/nixos.nix self;

      devShells.x86_64-linux.default = pkgs.mkShell { packages = hubTools; shellHook = hooks; };

      devShells.x86_64-linux.big-walk = pkgs.mkShell {
        packages = hubTools ++ driveTools ++ (with pkgs; [
          dotnet-sdk_8
          ilspycmd
          libavif
        ]);
        DOTNET_CLI_TELEMETRY_OPTOUT = "1";
        shellHook = hooks;
      };

      # For driving any game with tools/game, whose own shell, if it has one, adds the same tools.
      devShells.x86_64-linux.drive = pkgs.mkShell { packages = hubTools ++ driveTools; shellHook = hooks; };

      devShells.x86_64-linux.cyberpunk-2077 = pkgs.mkShell { packages = hubTools ++ driveTools; shellHook = hooks; };
    };
}
