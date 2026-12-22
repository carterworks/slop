{
  description = "Every device's reverse-engineering environment, one dev shell each";

  inputs = {
    samsung-c34j79-monitor.url = "path:./samsung-c34j79-monitor";
    "8bitdo-ultimate-2-bluetooth".url = "path:./8bitdo-ultimate-2-bluetooth";
    logitech-c615-webcam.url = "path:./logitech-c615-webcam";
  };

  outputs =
    { self, ... }@inputs:
    let
      devices = removeAttrs inputs [ "self" ];
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
    in
    {
      devShells = builtins.listToAttrs (
        map (system: {
          name = system;
          value = builtins.mapAttrs (_: device: device.devShells.${system}.default) devices;
        }) systems
      );
    };
}
