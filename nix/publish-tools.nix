{ lib, stdenv, fetchurl, autoPatchelfHook, symlinkJoin, nodejs_26 }:
let
  oldestPnpmProvenOnTrustedPublishing = "12.21.0";
  version = oldestPnpmProvenOnTrustedPublishing;
  platforms = {
    x86_64-linux = {
      name = "linux-x64";
      hash = "sha512-8eufCjHXspKbNS/kh8q4Q0gqJoOuvC4Q5pgos6XS8By/nAMtP+jf8F1Cw9er840kfAX+PJ/ts+A9qnLE91rvXQ==";
    };
    aarch64-linux = {
      name = "linux-arm64";
      hash = "sha512-4Oj/iF2TDCe2lcH0n4TupPR5sSdrNLclJB6xBElLMPCUOAvBhdf2rRlSaO5M4erJ6g4Fyy7YTXTpcmfFsKyxEA==";
    };
  };
  platform = platforms.${stdenv.hostPlatform.system};
  pnpm = stdenv.mkDerivation {
    pname = "pnpm-bin";
    inherit version;
    src = fetchurl {
      url = "https://registry.npmjs.org/@pnpm/exe.${platform.name}/-/exe.${platform.name}-${version}.tgz";
      inherit (platform) hash;
    };
    nativeBuildInputs = [ autoPatchelfHook ];
    buildInputs = [ (lib.getLib stdenv.cc.cc) ];
    dontStrip = true;
    installPhase = ''
      install -Dm755 pnpm "$out/bin/pnpm"
    '';
    doInstallCheck = true;
    installCheckPhase = ''
      [ "$(HOME=$TMPDIR "$out/bin/pnpm" --version)" = "${version}" ]
    '';
  };
in
symlinkJoin {
  name = "publish-tools";
  paths = [ nodejs_26 pnpm ];
}
