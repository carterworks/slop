self:
{ lib, pkgs, ... }:
{
  options.services.gbsp = {
    enable = lib.mkEnableOption "the GBSP hub as a systemd user service";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 8787;
    };
  };
}
