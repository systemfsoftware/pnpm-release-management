args@{ lib, writeShellApplication, bubblewrap, socat, nodejs_26, cacert, coreutils, git, bash, nix, ... }:
let
  pnpm = args.pnpm or null;
  # tool-sandbox's lib.delegationGate { name = "sandbox"; }; without it the sandbox never stands down.
  delegationGate = args.delegationGate or null;
  substitutions = {
    node = lib.getExe nodejs_26;
    egressProxy = builtins.path { path = ./egress-proxy.mjs; name = "egress-proxy.mjs"; };
    caBundle = "${cacert}/etc/ssl/certs/ca-bundle.crt";
    bwrap = lib.getExe bubblewrap;
    socat = lib.getExe socat;
    sh = lib.getExe bash;
    sleep = "${coreutils}/bin/sleep";
    nixStore = lib.getExe' nix "nix-store";
    env = "${coreutils}/bin/env";
    delegationGate = if delegationGate == null then "" else "${delegationGate}/bin/sandbox-delegation-gate";
  };
in
writeShellApplication {
  name = "sandbox";
  runtimeInputs = [ coreutils git ] ++ lib.optional (pnpm != null) pnpm;
  text = lib.replaceStrings
    (map (name: "@${name}@") (builtins.attrNames substitutions))
    (map toString (builtins.attrValues substitutions))
    (builtins.readFile ./sandbox.sh);
}
