{
  description = "Minecraft 26.1 Fabric server with 30-second ZFS snapshot backups";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          fabricServer = pkgs.callPackage ./nix/fabric-server.nix { };
        in
        {
          fabric-server = fabricServer;
          default = fabricServer;
        }
      );

      nixosModules = {
        minecraft-fabric = ./nix/minecraft-fabric.nix;
        default = self.nixosModules.minecraft-fabric;
      };

      checks = forAllSystems (
        pkgs:
        let
          evaluated = pkgs.nixos {
            imports = [ self.nixosModules.minecraft-fabric ];
            services.minecraft-fabric = {
              enable = true;
              eula = true;
              backups.dataset = "zroot/data/minecraft";
            };
            system.stateVersion = "26.11";
          };
        in
        {
          module-eval = pkgs.writeText "minecraft-fabric-module-eval" ''
            ${evaluated.config.systemd.services.minecraft-fabric.serviceConfig.ExecStart}
            ${evaluated.config.systemd.timers.minecraft-snapshot.timerConfig.OnUnitActiveSec}
            ${evaluated.config.systemd.services.minecraft-snapshot.serviceConfig.ExecStart}
            ${pkgs.lib.concatStringsSep " " evaluated.config.systemd.services.minecraft-snapshot.serviceConfig.ExecStartPre}
            ${pkgs.lib.concatStringsSep " " evaluated.config.systemd.services.minecraft-snapshot.serviceConfig.ExecStartPost}
            ${evaluated.config.systemd.services.minecraft-snapshot-prune.serviceConfig.ExecStart}
            ${evaluated.config.systemd.services.minecraft-map-video.serviceConfig.ExecStart}
            ${evaluated.config.services.minecraft-fabric.map.outputDir}
          '';
        }
      );

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
