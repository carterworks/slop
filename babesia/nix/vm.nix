# Presses the real buttons against a pool that only exists in a virtual machine.
{ pkgs, blood, clang, ... }:
let
  babesia = import ./package.nix { inherit pkgs blood clang; };
in
pkgs.testers.runNixOSTest {
  name = "babesia-zfs";
  nodes.machine =
    { pkgs, ... }:
    {
      virtualisation = {
        memorySize = 1536;
        cores = 4;
        emptyDiskImages = [ 512 ];
      };
      networking.hostId = "8425e349";
      boot.supportedFilesystems = [ "zfs" ];
      hardware.graphics.enable = true;
      services.openssh.enable = true;
      programs.ssh.extraConfig = "StrictHostKeyChecking accept-new";
      users.users.alice = {
        isNormalUser = true;
        password = "candy cane";
        extraGroups = [ "wheel" ];
      };
      environment.systemPackages = [ babesia ];
      environment.variables.VK_DRIVER_FILES = "/run/opengl-driver/share/vulkan/icd.d/lvp_icd.${pkgs.stdenv.hostPlatform.uname.processor}.json";
    };
  testScript = builtins.readFile ./vm.py;
}
